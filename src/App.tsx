import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Camera,
  CheckCheck,
  Clock,
  Cloud,
  CopyPlus,
  Download,
  Eye,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HardDrive,
  History,
  Images,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Menu,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sparkles,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  CUSTOM_BRANCH_OPTION,
  FACILITY_BRANCHES,
  HOW_TO_FILL_INSTRUCTION,
  IQAF_BASIS_STATEMENT,
  REPORT_CC_LINE,
  REPORT_CONFIDENTIALITY_NOTICE,
  REPORT_CREATED_BY_LINE,
  SECTION_RANGE_LABEL,
  STORE_BRANCHES,
  TOTAL_ITEMS_COUNT,
  TOTAL_SECTIONS_COUNT,
  computeNextBranchReportSequence,
  createBlankInspection,
  createEmptyResponse,
  createSampleInspection,
  formatReportNo,
  getCurrentTimeString,
  getInspectionShortYear,
  isPresetBranch,
  normalizeBranchName,
  resolveReportSequenceMap,
  type ReportSequenceRecord,
} from './data/checklistData';
import {
  auth,
  clearGoogleDriveAccessToken,
  extractFirebaseErrorDetails,
  getGoogleDriveAccessToken,
  getOrCreatePublicInspectorId,
  signInWithGoogle,
  signOutUser,
  subscribeGoogleDriveAuth,
} from './firebase';
import type {
  ChecklistHistoryEntry,
  InspectionReport,
  ItemResponse,
  PdfExportOptions,
  PhotoProof,
  PhotoUploadAttemptLog,
  PhotoUploadDiagnostic,
  ReportCollaborationInfo,
  SignOffEntry,
  SignOffRoleKey,
  StoredPhotoRecord,
} from './types/inspection';
import {
  CLIENT_SESSION_ID,
  type CloudReportSummary,
  type ReportDirtyDelta,
  applyRemotePhotosEventToReport,
  applyRemoteRawDataToReport,
  autosaveReportDocumentOnline,
  claimShareLinkOnline,
  clearCloudReportCache,
  deletePhotosBatchOnline,
  deleteReportOnline,
  deleteSinglePhotoOnline,
  duplicateReportOnline,
  getShareLinkPreviewOnline,
  leaveSharedReportOnline,
  loadAllUserPhotosOnline,
  loadChecklistHistoryOnline,
  loadReportWithPhotosOnline,
  sanitizeId,
  saveChecklistHistoryOnline,
  saveReportOnline,
  subscribeToActiveReport,
  subscribeToSharedReports,
  subscribeToUserReports,
  updatePhotoCaptionOnline,
  updatePhotosCaptionBatchOnline,
  uploadSinglePhotoImmediatelyOnline,
} from './utils/cloudReports';
import {
  realtimeSync,
  type LiveInspectorPresence,
  type RealtimeConnectionStatus,
} from './utils/realtimeSync';
import {
  formatTakenTimestamp,
  getHdUploadsPreference,
  setHdUploadsPreference,
} from './utils/imageUtils';
import {
  exportBlankChecklistDocx,
  exportInspectionToDocx,
} from './utils/docxExporter';
import {
  exportBlankChecklistExcel,
  exportInspectionToExcel,
} from './utils/excelExporter';
import {
  collectIndexedPhotos,
  exportBlankChecklistPdf,
  exportInspectionToPdf,
  exportMergedReportsToPdf,
} from './utils/pdfExporter';
import {
  type BackgroundSyncPhotoItem,
  type BackgroundSyncState,
  INITIAL_BACKGROUND_SYNC_STATE,
  PhotoBackgroundSyncService,
} from './utils/photoBackgroundSync';
import {
  buildChecklistHistoryEntry,
  deleteSavedReportFromDb,
  deleteStoredPhotoFromDb,
  extractPhotoRecordsFromReport,
  hasReportMeaningfulDifference,
  isLocalStorageQuotaError,
  loadActiveDraftFromDb,
  loadAllStoredPhotosFromDb,
  loadChecklistHistoryForReportFromDb,
  loadDraftSyncStateFromDb,
  loadSavedReportsFromDb,
  saveActiveDraftToDb,
  saveChecklistHistoryEntryToDb,
  saveDraftSyncStateToDb,
  saveReportSnapshotToDb,
  upsertStoredPhotoInDb,
} from './utils/storageDb';
import { AuthGateScreen } from './components/AuthGateScreen';
import { BlankSheetMenuButton } from './components/BlankSheetMenuButton';
import { BranchDashboardView } from './components/BranchDashboardView';
import { CameraCaptureModal } from './components/CameraCaptureModal';
import { ChecklistHistoryModal } from './components/ChecklistHistoryModal';
import { EmailReportModal } from './components/EmailReportModal';
import { GoogleDriveModal } from './components/GoogleDriveModal';
import { InspectionItemRow } from './components/InspectionItemRow';
import { InspectionSummaryView } from './components/InspectionSummaryView';
import { JiangNanLogo } from './components/JiangNanLogo';
import {
  type CloudSaveErrorInfo,
  NetworkStatusIndicator,
} from './components/NetworkStatusIndicator';
import { OfflineShellHeaderBanner } from './components/OfflineShellHeaderBanner';
import { PhotoLightbox } from './components/PhotoLightbox';
import { PhotoUploadDiagnosticOverlay } from './components/PhotoUploadDiagnosticOverlay';
import { PhotoVaultView } from './components/PhotoVaultView';
import { PinCodeGateScreen } from './components/PinCodeGateScreen';
import {
  PinConfirmationModal,
  type PinConfirmationRequest,
} from './components/PinConfirmationModal';
import { PublicOnlineReportView } from './components/PublicOnlineReportView';
import { PublicQrCodeModal } from './components/PublicQrCodeModal';
import { ReportPreview } from './components/ReportPreview';
import {
  type MergedReportSelectionItem,
  ReportsLibraryView,
} from './components/ReportsLibraryView';
import { ShareReportModal } from './components/ShareReportModal';
import { SignaturePad } from './components/SignaturePad';
import {
  ACCOUNT_INSPECTOR_NAMES,
  type ActiveUserAccount,
  getAccountInspectorName,
  logoutActiveAccount,
  resolveCurrentAccountActorName,
} from './utils/accountAuth';
import {
  type AppShellDetectionSnapshot,
  checkForAppShellUpdates,
  initializeAppShellDetection,
  subscribeToAppShellStatus,
} from './utils/appShellStatus';
import {
  getDriveAutoSyncSetting,
  setDriveAutoSyncSetting,
  uploadDownloadedReportToDrive,
  uploadMergedReportToDrive,
  uploadPhotoProofToDrive,
} from './utils/googleDriveSync';

type ViewMode = 'dashboard' | 'reports' | 'form' | 'summary' | 'photos' | 'report';
type FilterMode = 'all' | 'unanswered' | 'Yes' | 'No' | 'N/A' | 'photos';

type LightboxState =
  | {
      kind: 'current';
      itemNumber: number;
      itemText: string;
      photoId: string;
    }
  | {
      kind: 'stored';
      record: StoredPhotoRecord;
    };

function formatRelativeTime(
  iso: string | null | undefined,
  referenceMs: number
): string {
  const ts = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ts)) return 'just now';
  const diffSec = Math.max(0, Math.floor((referenceMs - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString();
}

export default function App() {
  // Username + PIN Account Session (verified server-side; token held strictly in memory)
  const [activeAccount, setActiveAccount] = useState<ActiveUserAccount | null>(
    null
  );
  const activeAccountRef = useRef<ActiveUserAccount | null>(null);
  activeAccountRef.current = activeAccount;
  const isPinUnlocked = activeAccount !== null;

  const handleUnlockPin = useCallback((account: ActiveUserAccount) => {
    setActiveAccount(account);
  }, []);

  const handleLockPin = useCallback(() => {
    void logoutActiveAccount();
    setActiveAccount(null);
  }, []);

  // Auth & Online Cloud state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const publicInspectorId = useMemo(() => getOrCreatePublicInspectorId(), []);
  const effectiveUid = activeAccount?.uid || user?.uid || publicInspectorId;
  const [cloudReports, setCloudReports] = useState<CloudReportSummary[]>([]);
  const [sharedReports, setSharedReports] = useState<CloudReportSummary[]>([]);
  const [activeCollaboration, setActiveCollaboration] =
    useState<ReportCollaborationInfo | null>(null);
  const [shareModalReportId, setShareModalReportId] = useState<string | null>(
    null
  );
  const [remoteUpdateNotice, setRemoteUpdateNotice] = useState<{
    version: number;
    editorName: string;
  } | null>(null);
  const [realtimeStatus, setRealtimeStatus] =
    useState<RealtimeConnectionStatus>(() => realtimeSync.getStatus());
  const [liveInspectors, setLiveInspectors] = useState<LiveInspectorPresence[]>(
    []
  );
  const [recentRemoteEdits, setRecentRemoteEdits] = useState<
    Record<number, { editorName: string; color: string; at: number }>
  >({});
  const [lastLiveActivity, setLastLiveActivity] = useState<{
    editorName: string;
    summary: string;
    at: string;
  } | null>(null);
  const [pendingShareLinkToken, setPendingShareLinkToken] = useState<
    string | null
  >(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('share');
  });
  const [pendingDirectReportId, setPendingDirectReportId] = useState<
    string | null
  >(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('report');
  });
  const [pendingPublicReportId, setPendingPublicReportId] = useState<
    string | null
  >(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('public');
  });
  const [isPublicViewOpen, setIsPublicViewOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('public'));
  });
  const [isLoadingPublicReport, setIsLoadingPublicReport] = useState<boolean>(
    () => {
      if (typeof window === 'undefined') return false;
      const params = new URLSearchParams(window.location.search);
      return Boolean(params.get('public'));
    }
  );
  const [isQrModalOpen, setIsQrModalOpen] = useState<boolean>(false);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState<boolean>(false);
  const [isDriveConnected, setIsDriveConnected] = useState<boolean>(() =>
    Boolean(getGoogleDriveAccessToken())
  );
  const [driveAutoUploadEnabled, setDriveAutoUploadEnabled] = useState<boolean>(
    () => getDriveAutoSyncSetting()
  );
  const [isUploadingToDrive, setIsUploadingToDrive] = useState<boolean>(false);
  const [recentDriveUploadNote, setRecentDriveUploadNote] = useState<
    string | null
  >(null);

  useEffect(() => {
    setIsDriveConnected(Boolean(getGoogleDriveAccessToken()));
    return subscribeGoogleDriveAuth((token) => {
      setIsDriveConnected(Boolean(token));
    });
  }, []);

  const handleToggleDriveAutoUpload = useCallback((enabled: boolean) => {
    setDriveAutoUploadEnabled(enabled);
    setDriveAutoSyncSetting(enabled);
  }, []);
  const [isClaimingShareLink, setIsClaimingShareLink] = useState(false);
  const [loadingCloudReports, setLoadingCloudReports] = useState(false);
  const [cloudPhotos, setCloudPhotos] = useState<StoredPhotoRecord[]>([]);
  const [isSavingOnline, setIsSavingOnline] = useState(false);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('iqaf005_autosave_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [hdUploadsEnabled, setHdUploadsEnabled] = useState<boolean>(() =>
    getHdUploadsPreference()
  );
  const [hasUnsavedCloudChanges, setHasUnsavedCloudChanges] = useState(false);
  const [lastCloudSaveError, setLastCloudSaveError] =
    useState<CloudSaveErrorInfo | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [busyReportId, setBusyReportId] = useState<string | null>(null);
  const [isExportingMergedPdf, setIsExportingMergedPdf] = useState(false);
  const [mergedPdfProgress, setMergedPdfProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);

  // Active working report & local IndexedDB cache
  const [report, setReport] = useState<InspectionReport>(createBlankInspection);
  const [customBranchForReportId, setCustomBranchForReportId] = useState<string | null>(null);
  const [localReports, setLocalReports] = useState<InspectionReport[]>([]);
  const [localPhotos, setLocalPhotos] = useState<StoredPhotoRecord[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);

  // Navigation & UI state
  const [viewMode, setViewMode] = useState<ViewMode>('form');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSectionCode, setActiveSectionCode] = useState<string>('ALL');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isNetworkOffline, setIsNetworkOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [appShellSnapshot, setAppShellSnapshot] =
    useState<AppShellDetectionSnapshot>({
      bootedFromOfflineCache:
        typeof navigator !== 'undefined' ? !navigator.onLine : false,
      cachedAt: null,
      updateAvailable: false,
    });
  const [isCheckingAppUpdates, setIsCheckingAppUpdates] = useState(false);
  const [shellUpdateNote, setShellUpdateNote] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [relativeNowMs, setRelativeNowMs] = useState<number>(() => Date.now());

  const [exportOptions, setExportOptions] = useState<PdfExportOptions>({
    includeSummary: true,
    includePhotoAppendix: true,
    includeInlineThumbnails: false,
    includeConfidentialWatermark: true,
  });

  const [lightboxState, setLightboxState] = useState<LightboxState | null>(null);
  const [cameraTarget, setCameraTarget] = useState<{
    itemNumber: number;
    itemText: string;
  } | null>(null);
  const [emailReportTarget, setEmailReportTarget] =
    useState<InspectionReport | null>(null);
  const [uploadDiagnostics, setUploadDiagnostics] = useState<
    PhotoUploadDiagnostic[]
  >([]);
  const [diagnosticsOverlayOpen, setDiagnosticsOverlayOpen] = useState(false);
  const [backgroundSyncState, setBackgroundSyncState] =
    useState<BackgroundSyncState>(INITIAL_BACKGROUND_SYNC_STATE);
  const [pinConfirmRequest, setPinConfirmRequest] =
    useState<PinConfirmationRequest | null>(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<ChecklistHistoryEntry[]>(
    []
  );
  const [loadingHistory, setLoadingHistory] = useState(false);
  const lastHistorySavedAtRef = useRef<Map<string, number>>(new Map());
  const lastHistorySnapshotRef = useRef<Map<string, InspectionReport>>(
    new Map()
  );
  const saveTimerRef = useRef<number | null>(null);
  const cloudAutosaveTimerRef = useRef<number | null>(null);
  const autosaveRetryTimerRef = useRef<number | null>(null);
  const autoSaveInFlightRef = useRef<boolean>(false);
  const pendingAutosaveFollowUpRef = useRef<boolean>(false);
  const saveUrgencyRef = useRef<'instant' | 'typing'>('typing');
  const editVersionRef = useRef<number>(0);
  const dirtyFieldsRef = useRef<{
    full: boolean;
    meta: boolean;
    items: Set<number>;
    signOffKeys: Set<SignOffRoleKey>;
    photoIds: Set<string>;
  }>({
    full: false,
    meta: false,
    items: new Set(),
    signOffKeys: new Set(),
    photoIds: new Set(),
  });
  const captionTimersRef = useRef<Map<string, number>>(new Map());
  const uploadRunTokensRef = useRef<Map<string, number>>(new Map());
  const backgroundSyncServiceRef = useRef<PhotoBackgroundSyncService | null>(
    null
  );
  const fetchedPhotoCountsRef = useRef<Map<string, number>>(new Map());
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const effectiveUidRef = useRef<string>(effectiveUid);
  effectiveUidRef.current = effectiveUid;
  const reportRef = useRef<InspectionReport>(report);
  reportRef.current = report;
  const localReportsRef = useRef<InspectionReport[]>(localReports);
  localReportsRef.current = localReports;
  const sharedReportsRef = useRef<CloudReportSummary[]>(sharedReports);
  sharedReportsRef.current = sharedReports;
  const autoSaveEnabledRef = useRef<boolean>(autoSaveEnabled);
  autoSaveEnabledRef.current = autoSaveEnabled;
  const activeCollaborationRef = useRef<ReportCollaborationInfo | null>(
    activeCollaboration
  );
  activeCollaborationRef.current = activeCollaboration;
  const hasUnsavedCloudChangesRef = useRef<boolean>(hasUnsavedCloudChanges);
  hasUnsavedCloudChangesRef.current = hasUnsavedCloudChanges;
  const lastSyncedAtRef = useRef<string | null>(lastSyncedAt);
  lastSyncedAtRef.current = lastSyncedAt;
  const autoHydratedLatestCloudReportRef = useRef<boolean>(false);

  const isReadOnlyViewer = activeCollaboration?.accessRole === 'viewer';

  const persistActiveSyncState = useCallback(
    (overrides?: {
      reportId?: string;
      hasUnsavedCloudChanges?: boolean;
      lastSyncedAt?: string | null;
    }) => {
      const targetReportId = overrides?.reportId ?? reportRef.current.id;
      const unsaved =
        overrides?.hasUnsavedCloudChanges ?? hasUnsavedCloudChangesRef.current;
      const syncedAt =
        overrides?.lastSyncedAt !== undefined
          ? overrides.lastSyncedAt
          : lastSyncedAtRef.current;
      void saveDraftSyncStateToDb({
        reportId: targetReportId,
        hasUnsavedCloudChanges: unsaved,
        lastSyncedAt: syncedAt,
        dirtyFull: dirtyFieldsRef.current.full,
        dirtyMeta: dirtyFieldsRef.current.meta,
        dirtyItemNumbers: Array.from(dirtyFieldsRef.current.items),
        dirtySignOffKeys: Array.from(dirtyFieldsRef.current.signOffKeys),
        dirtyPhotoIds: Array.from(dirtyFieldsRef.current.photoIds),
        updatedAt: new Date().toISOString(),
      });
    },
    []
  );

  const resetDirtyTracker = () => {
    dirtyFieldsRef.current = {
      full: false,
      meta: false,
      items: new Set(),
      signOffKeys: new Set(),
      photoIds: new Set(),
    };
  };

  const createBlankInspectionForAccount = useCallback(
    (targetAccount?: ActiveUserAccount | null): InspectionReport => {
      const fresh = createBlankInspection();
      const autoInspectorName =
        getAccountInspectorName(targetAccount ?? activeAccountRef.current) ||
        userRef.current?.displayName ||
        '';
      if (autoInspectorName) {
        fresh.meta.inspectedBy = autoInspectorName;
        fresh.signOffs.performedBy.printedName = autoInspectorName;
      }
      return fresh;
    },
    []
  );

  // Automatically populate "Inspected By" (and "Performed By" printed name) from the signed-in LND / QA account
  useEffect(() => {
    if (!isHydrated || !activeAccount || isReadOnlyViewer) return;
    const autoInspectorName = getAccountInspectorName(activeAccount);
    if (!autoInspectorName) return;

    const defaultAccountNames = new Set<string>(
      Object.values(ACCOUNT_INSPECTOR_NAMES)
    );

    setReport((prev) => {
      const currentInspectedBy = prev.meta.inspectedBy.trim();
      const currentPerformedBy =
        prev.signOffs.performedBy.printedName.trim();

      const hasAnyResponses = Object.values(prev.responses).some(
        (r) =>
          Boolean(r.complied) ||
          Boolean(r.deviation.trim()) ||
          Boolean(r.correctiveAction.trim()) ||
          r.photos.length > 0
      );
      const isSavedReport =
        cloudReports.some((r) => r.id === prev.id) ||
        sharedReports.some((r) => r.id === prev.id) ||
        localReportsRef.current.some((r) => r.id === prev.id);
      const isFreshBlankDraft = !hasAnyResponses && !isSavedReport;

      const shouldUpdateInspectedBy =
        !currentInspectedBy ||
        (isFreshBlankDraft &&
          defaultAccountNames.has(currentInspectedBy) &&
          currentInspectedBy !== autoInspectorName);

      const shouldUpdatePerformedBy =
        !currentPerformedBy ||
        (isFreshBlankDraft &&
          !prev.signOffs.performedBy.signatureDataUrl &&
          defaultAccountNames.has(currentPerformedBy) &&
          currentPerformedBy !== autoInspectorName);

      if (!shouldUpdateInspectedBy && !shouldUpdatePerformedBy) {
        return prev;
      }

      const next: InspectionReport = {
        ...prev,
        meta: shouldUpdateInspectedBy
          ? { ...prev.meta, inspectedBy: autoInspectorName }
          : prev.meta,
        signOffs: shouldUpdatePerformedBy
          ? {
              ...prev.signOffs,
              performedBy: {
                ...prev.signOffs.performedBy,
                printedName: autoInspectorName,
              },
            }
          : prev.signOffs,
      };
      reportRef.current = next;
      return next;
    });
  }, [
    activeAccount,
    isHydrated,
    isReadOnlyViewer,
    cloudReports,
    sharedReports,
  ]);

  const clearUrlShareParams = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (
      url.searchParams.has('share') ||
      url.searchParams.has('report') ||
      url.searchParams.has('public')
    ) {
      url.searchParams.delete('share');
      url.searchParams.delete('report');
      url.searchParams.delete('public');
      window.history.replaceState({}, '', url.toString());
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const requestPinConfirmation = useCallback(
    (request: PinConfirmationRequest) => {
      setPinConfirmRequest(request);
    },
    []
  );

  const recordChecklistHistorySnapshot = useCallback(
    async (
      targetReport: InspectionReport,
      actionType: 'autosave' | 'manual_save' | 'checkpoint' | 'restore',
      options?: {
        actionLabel?: string;
        changeSummary?: string;
        actorName?: string;
        force?: boolean;
      }
    ): Promise<ChecklistHistoryEntry | null> => {
      const cleanId = sanitizeId(targetReport.id, 'insp');
      const nowMs = Date.now();
      const previousReport = lastHistorySnapshotRef.current.get(cleanId) ?? null;

      // For automatic change tracking, skip only if there is no meaningful difference from the previous snapshot
      if (
        actionType === 'autosave' &&
        !options?.force &&
        previousReport &&
        !hasReportMeaningfulDifference(targetReport, previousReport)
      ) {
        return null;
      }

      // Update baseline synchronously so concurrent local/cloud save triggers never duplicate the same change
      lastHistorySavedAtRef.current.set(cleanId, nowMs);
      lastHistorySnapshotRef.current.set(cleanId, targetReport);

      const actorName =
        options?.actorName?.trim() ||
        resolveCurrentAccountActorName(activeAccountRef.current, userRef.current);
      const defaultActionLabel =
        actionType === 'manual_save'
          ? 'Saved Online'
          : actionType === 'checkpoint'
            ? 'Manual Checkpoint'
            : actionType === 'restore'
              ? 'Restored Version'
              : 'Live Change Recorded';
      const nextSyncVer =
        (activeCollaborationRef.current?.syncVersion ?? 0) + 1;

      const builtEntry = buildChecklistHistoryEntry({
        report: targetReport,
        previousReport,
        syncVersion: nextSyncVer,
        actorName,
        actionLabel: options?.actionLabel || defaultActionLabel,
      });
      const entry: ChecklistHistoryEntry = options?.changeSummary
        ? { ...builtEntry, changeSummary: options.changeSummary }
        : builtEntry;

      await Promise.allSettled([
        saveChecklistHistoryEntryToDb(entry),
        saveChecklistHistoryOnline(entry),
      ]);

      setHistoryEntries((prev) => {
        if (prev.length > 0 && prev[0].reportId !== cleanId) return prev;
        const filtered = prev.filter((e) => e.id !== entry.id);
        return [entry, ...filtered].sort(
          (a, b) =>
            (b.savedAtIso || '').localeCompare(a.savedAtIso || '') ||
            b.syncVersion - a.syncVersion
        );
      });

      return entry;
    },
    []
  );

  const refreshReportHistoryEntries = useCallback(
    async (
      reportId: string,
      vaultPhotos: StoredPhotoRecord[],
      fallbackSignOffs: InspectionReport['signOffs']
    ) => {
      const cleanId = sanitizeId(reportId, 'insp');
      setLoadingHistory(true);
      try {
        const [localList, cloudList] = await Promise.all([
          loadChecklistHistoryForReportFromDb(cleanId),
          loadChecklistHistoryOnline(cleanId, vaultPhotos, fallbackSignOffs),
        ]);
        const byId = new Map<string, ChecklistHistoryEntry>();
        for (const item of cloudList) byId.set(item.id, item);
        for (const item of localList) byId.set(item.id, item);
        const merged = Array.from(byId.values()).sort(
          (a, b) =>
            (b.savedAtIso || '').localeCompare(a.savedAtIso || '') ||
            b.syncVersion - a.syncVersion
        );
        if (merged.length > 0) {
          lastHistorySnapshotRef.current.set(cleanId, merged[0].snapshot);
        }
        setHistoryEntries(merged);
      } finally {
        setLoadingHistory(false);
      }
    },
    []
  );

  // Refresh relative "Last modified" display every 15s and immediately when timestamps change
  useEffect(() => {
    setRelativeNowMs(Date.now());
    const id = window.setInterval(() => {
      setRelativeNowMs(Date.now());
    }, 15000);
    return () => window.clearInterval(id);
  }, [report.updatedAt, lastSyncedAt]);

  // Track global browser offline/online state (covers auth gate as well as main app)
  useEffect(() => {
    const handleWindowOffline = () => {
      setIsNetworkOffline(true);
    };
    const handleWindowOnline = () => {
      // When signed in, NetworkStatusIndicator verifies real reachability before clearing;
      // on the auth gate, clear immediately on browser online.
      if (!userRef.current) {
        setIsNetworkOffline(false);
      }
    };
    window.addEventListener('offline', handleWindowOffline);
    window.addEventListener('online', handleWindowOnline);
    return () => {
      window.removeEventListener('offline', handleWindowOffline);
      window.removeEventListener('online', handleWindowOnline);
    };
  }, []);

  // Detect whether the current page booted from an offline cached app shell
  useEffect(() => {
    const unsubscribe = subscribeToAppShellStatus((snapshot) => {
      setAppShellSnapshot(snapshot);
    });
    void initializeAppShellDetection();
    return unsubscribe;
  }, []);

  const handleCheckForAppUpdates = useCallback(async () => {
    setIsCheckingAppUpdates(true);
    setShellUpdateNote('Fetching latest app shell…');
    try {
      const result = await checkForAppShellUpdates();
      if (result.status === 'offline') {
        setIsNetworkOffline(true);
        setShellUpdateNote(result.message);
        showToast(result.message);
      } else if (result.shouldReload) {
        setShellUpdateNote(result.message);
        showToast(result.message);
        window.setTimeout(() => {
          window.location.reload();
        }, 450);
      } else {
        setIsNetworkOffline(false);
        setShellUpdateNote(null);
        showToast(result.message);
      }
    } finally {
      setIsCheckingAppUpdates(false);
    }
  }, []);

  const isRunningFromOfflineCache =
    appShellSnapshot.bootedFromOfflineCache ||
    appShellSnapshot.updateAvailable ||
    isNetworkOffline;

  // Track Firebase auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Subscribe to online Firestore reports (public & signed-in) once auth initializes
  useEffect(() => {
    if (!authReady) {
      setCloudReports([]);
      setSharedReports([]);
      setCloudPhotos([]);
      fetchedPhotoCountsRef.current.clear();
      setActiveCollaboration(null);
      setRemoteUpdateNotice(null);
      setLastCloudSaveError(null);
      setLoadingCloudReports(false);
      return;
    }

    setLoadingCloudReports(true);
    const unsubOwned = subscribeToUserReports(
      effectiveUid,
      user?.email,
      (list) => {
        setCloudReports(list);
        setLoadingCloudReports(false);
      },
      (err) => {
        setLoadingCloudReports(false);
        const msg = err.message || '';
        if (
          msg.toLowerCase().includes('quota') ||
          msg.toLowerCase().includes('resource-exhausted')
        ) {
          return;
        }
        console.warn('[CloudReports] Online sync notice:', msg);
      }
    );

    const unsubShared = user?.email
      ? subscribeToSharedReports(
          effectiveUid,
          user.email,
          (list) => {
            setSharedReports(list);
          },
          (err) => {
            console.warn('[SharedReports] Listener warning:', err.message);
          }
        )
      : () => {
          setSharedReports([]);
        };

    return () => {
      unsubOwned();
      unsubShared();
    };
  }, [authReady, effectiveUid, user?.email]);

  // Handle incoming ?public=<id>, ?share=<token>, or ?report=<id> links
  useEffect(() => {
    if (!authReady) return;
    if (
      !pendingPublicReportId &&
      !pendingShareLinkToken &&
      !pendingDirectReportId
    ) {
      return;
    }

    let cancelled = false;

    const processIncomingLink = async () => {
      // 1. Public Read-Only QR Code link (?public=<reportId>) — available to everyone with zero sign-in
      if (pendingPublicReportId) {
        setIsLoadingPublicReport(true);
        setIsPublicViewOpen(true);
        try {
          let targetReportId = pendingPublicReportId;
          if (pendingShareLinkToken) {
            const preview = await getShareLinkPreviewOnline(
              pendingShareLinkToken
            );
            if (preview && preview.active && preview.reportId) {
              targetReportId = preview.reportId;
            }
          }
          const loaded = await loadReportWithPhotosOnline(
            effectiveUid,
            targetReportId,
            user?.email
          );
          if (cancelled) return;
          if (loaded) {
            lastHistorySnapshotRef.current.set(
              sanitizeId(loaded.report.id, 'insp'),
              loaded.report
            );
            setReport(loaded.report);
            setActiveCollaboration({
              ...loaded.collaboration,
              accessRole: 'viewer',
            });
            setHasUnsavedCloudChanges(false);
            setLastSyncedAt(
              loaded.report.updatedAt || new Date().toISOString()
            );
            setRemoteUpdateNotice(null);
            resetDirtyTracker();
          } else {
            const localMatch = localReports.find(
              (r) => r.id === targetReportId
            );
            if (localMatch) {
              setReport(localMatch);
            } else if (report.id !== targetReportId) {
              showToast('Public online report could not be found');
            }
          }
        } catch {
          showToast('Could not load the public online report');
        } finally {
          if (!cancelled) {
            setIsLoadingPublicReport(false);
            setPendingPublicReportId(null);
            setPendingShareLinkToken(null);
          }
        }
        return;
      }

      if (pendingShareLinkToken) {
        // When recipient is not signed in with Google, allow PIN-authenticated inspectors to co-edit editor links,
        // and open unauthenticated visitors in Public Read-Only Online View with graphs
        if (!user || !user.email) {
          setIsLoadingPublicReport(true);
          if (!isPinUnlocked) {
            setIsPublicViewOpen(true);
          }
          try {
            const preview = await getShareLinkPreviewOnline(
              pendingShareLinkToken
            );
            if (cancelled) return;
            if (preview && preview.active && preview.reportId) {
              const loaded = await loadReportWithPhotosOnline(
                effectiveUid,
                preview.reportId,
                null
              );
              if (cancelled) return;
              if (loaded) {
                const resolvedRole =
                  preview.ownerId === effectiveUid
                    ? 'owner'
                    : isPinUnlocked && preview.role === 'editor'
                      ? 'editor'
                      : 'viewer';
                lastHistorySnapshotRef.current.set(
                  sanitizeId(loaded.report.id, 'insp'),
                  loaded.report
                );
                setReport(loaded.report);
                setActiveCollaboration({
                  ...loaded.collaboration,
                  accessRole: resolvedRole,
                });
                setHasUnsavedCloudChanges(false);
                setLastSyncedAt(
                  loaded.report.updatedAt || new Date().toISOString()
                );
                setRemoteUpdateNotice(null);
                resetDirtyTracker();
                if (isPinUnlocked) {
                  setIsPublicViewOpen(false);
                  setViewMode('form');
                  showToast(
                    resolvedRole === 'owner'
                      ? 'Opened your report from share link'
                      : `Opened shared report (${resolvedRole === 'editor' ? 'Can Edit' : 'View Only'})`
                  );
                }
              }
            } else {
              showToast('Shared link is invalid or has been revoked');
            }
          } catch {
            showToast('Could not open shared report link');
          } finally {
            if (!cancelled) {
              setIsLoadingPublicReport(false);
              setPendingShareLinkToken(null);
              if (isPinUnlocked) {
                clearUrlShareParams();
              }
            }
          }
          return;
        }
        setIsClaimingShareLink(true);
        try {
          const claimed = await claimShareLinkOnline(
            user.uid,
            user.email,
            pendingShareLinkToken
          );
          if (cancelled) return;
          const loaded = await loadReportWithPhotosOnline(
            user.uid,
            claimed.reportId,
            user.email
          );
          if (cancelled) return;
          if (loaded) {
            setReport(loaded.report);
            setActiveCollaboration(loaded.collaboration);
            setHasUnsavedCloudChanges(false);
            setLastSyncedAt(loaded.report.updatedAt || new Date().toISOString());
            setRemoteUpdateNotice(null);
            resetDirtyTracker();
            setViewMode('form');
            showToast(
              loaded.collaboration.accessRole === 'owner'
                ? 'Opened your report from share link'
                : `Opened shared report (${loaded.collaboration.accessRole === 'editor' ? 'Can Edit' : 'View Only'})`
            );
          } else {
            showToast('Shared report could not be found');
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setStorageWarning(
            msg.includes('invalid or has been revoked')
              ? msg
              : 'Could not open shared link. It may have been revoked by the report owner.'
          );
        } finally {
          if (!cancelled) {
            setIsClaimingShareLink(false);
            setPendingShareLinkToken(null);
            clearUrlShareParams();
          }
        }
        return;
      }

      if (pendingDirectReportId) {
        setIsClaimingShareLink(true);
        try {
          const loaded = await loadReportWithPhotosOnline(
            effectiveUid,
            pendingDirectReportId,
            user?.email
          );
          if (cancelled) return;
          if (loaded) {
            lastHistorySnapshotRef.current.set(
              sanitizeId(loaded.report.id, 'insp'),
              loaded.report
            );
            setReport(loaded.report);
            setActiveCollaboration(loaded.collaboration);
            setHasUnsavedCloudChanges(false);
            setLastSyncedAt(loaded.report.updatedAt || new Date().toISOString());
            setRemoteUpdateNotice(null);
            resetDirtyTracker();
            if (!isPinUnlocked) {
              setIsPublicViewOpen(true);
            } else {
              setViewMode('form');
            }
            showToast('Opened shared report');
          } else {
            showToast('Report not found or access not granted');
          }
        } catch {
          setStorageWarning(
            'Could not load the requested report.'
          );
        } finally {
          if (!cancelled) {
            setIsClaimingShareLink(false);
            setPendingDirectReportId(null);
            clearUrlShareParams();
          }
        }
      }
    };

    void processIncomingLink();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    user,
    effectiveUid,
    pendingPublicReportId,
    pendingShareLinkToken,
    pendingDirectReportId,
    isPinUnlocked,
    localReports,
    report.id,
  ]);

  const flashRemoteEditedItems = useCallback(
    (itemNumbers: number[], editorName: string, color = '#059669') => {
      if (itemNumbers.length === 0) return;
      const now = Date.now();
      setRecentRemoteEdits((prev) => {
        const next = { ...prev };
        for (const num of itemNumbers) {
          next[num] = { editorName, color, at: now };
        }
        return next;
      });
      window.setTimeout(() => {
        setRecentRemoteEdits((prev) => {
          let mutated = false;
          const next = { ...prev };
          for (const num of itemNumbers) {
            if (next[num] && next[num].at === now) {
              delete next[num];
              mutated = true;
            }
          }
          return mutated ? next : prev;
        });
      }, 4200);
    },
    []
  );

  // Real-time WebSocket connection status, live room presence, photo streaming, and reconnect flush
  useEffect(() => {
    const unsubStatus = realtimeSync.subscribeStatus(setRealtimeStatus);
    const unsubPresence = realtimeSync.subscribePresence(setLiveInspectors);
    const unsubReconnect = realtimeSync.subscribeReconnect(() => {
      if (
        autoSaveEnabledRef.current &&
        hasUnsavedCloudChangesRef.current &&
        activeCollaborationRef.current?.accessRole !== 'viewer'
      ) {
        void runCloudAutosave(userRef.current);
      }
    });
    const unsubPhotos = realtimeSync.subscribePhotosUpdated((ev) => {
      const safeCurrentId = sanitizeId(reportRef.current.id, 'insp');
      if (ev.sessionId && ev.sessionId === CLIENT_SESSION_ID) return;
      const isInitialHydrate = ev.sessionId === 'initial-hydrate';

      // Keep Photo Vault state updated in real time whenever any report's photos change
      if (ev.action === 'upsert' && Array.isArray(ev.addedPhotos) && ev.addedPhotos.length > 0) {
        setCloudPhotos((prev) => {
          const byId = new Map<string, StoredPhotoRecord>();
          for (const existing of prev) {
            byId.set(existing.id, existing);
          }
          for (const entry of ev.addedPhotos ?? []) {
            if (!entry?.id || !entry.data) continue;
            const pd = entry.data;
            const prevRec = byId.get(entry.id);
            const dataUrl =
              typeof pd.dataUrl === 'string' && pd.dataUrl
                ? pd.dataUrl
                : prevRec?.dataUrl ?? '';
            if (!dataUrl) continue;
            byId.set(entry.id, {
              id: entry.id,
              reportId: ev.reportId || String(pd.reportId ?? prevRec?.reportId ?? safeCurrentId),
              storeLocation: String(
                pd.storeLocation ?? prevRec?.storeLocation ?? 'Untitled Store'
              ),
              inspectionDate: String(
                pd.inspectionDate ?? prevRec?.inspectionDate ?? ''
              ),
              itemNumber: Number(pd.itemNumber ?? prevRec?.itemNumber ?? 1),
              sectionCode: String(pd.sectionCode ?? prevRec?.sectionCode ?? 'A'),
              sectionTitle: String(pd.sectionTitle ?? prevRec?.sectionTitle ?? ''),
              itemText: String(pd.itemText ?? prevRec?.itemText ?? ''),
              complied:
                pd.complied === 'Yes' || pd.complied === 'No' || pd.complied === 'N/A'
                  ? pd.complied
                  : prevRec?.complied ?? '',
              deviation: String(pd.deviation ?? prevRec?.deviation ?? ''),
              caption: String(pd.caption ?? prevRec?.caption ?? ''),
              capturedAt: String(
                pd.capturedAt ?? prevRec?.capturedAt ?? new Date().toISOString()
              ),
              fileName: String(pd.fileName ?? prevRec?.fileName ?? ''),
              dataUrl,
            });
          }
          return Array.from(byId.values()).sort((a, b) =>
            (b.capturedAt || '').localeCompare(a.capturedAt || '')
          );
        });
      } else if (
        ev.action === 'delete' &&
        Array.isArray(ev.deletedPhotoIds) &&
        ev.deletedPhotoIds.length > 0
      ) {
        const deletedSet = new Set(ev.deletedPhotoIds);
        setCloudPhotos((prev) => prev.filter((p) => !deletedSet.has(p.id)));
      }

      if (ev.reportId !== safeCurrentId) return;

      const { merged, changed, affectedItemNumbers } =
        applyRemotePhotosEventToReport(reportRef.current, ev);
      if (changed) {
        lastHistorySnapshotRef.current.set(safeCurrentId, merged);
        reportRef.current = merged;
        setReport(merged);
        setLastSyncedAt(ev.updatedAt || new Date().toISOString());
        if (!isInitialHydrate) {
          flashRemoteEditedItems(
            affectedItemNumbers,
            ev.editorName || 'Inspector'
          );
          const itemLabel =
            affectedItemNumbers.length === 1
              ? `Item #${affectedItemNumbers[0]}`
              : `${affectedItemNumbers.length} items`;
          setLastLiveActivity({
            editorName: ev.editorName || 'Inspector',
            summary:
              ev.action === 'delete'
                ? `removed photo on ${itemLabel}`
                : `updated photo on ${itemLabel}`,
            at: ev.updatedAt || new Date().toISOString(),
          });
          showToast(
            ev.action === 'delete'
              ? `${ev.editorName || 'Inspector'} removed a photo on ${itemLabel}`
              : `${ev.editorName || 'Inspector'} updated photo proof on ${itemLabel}`
          );
        }
      }
    });

    return () => {
      unsubStatus();
      unsubPresence();
      unsubReconnect();
      unsubPhotos();
    };
  }, [flashRemoteEditedItems]);

  useEffect(() => {
    setRecentRemoteEdits({});
    setLastLiveActivity(null);
  }, [report.id]);

  // Join the active inspection report WebSocket room for live multi-inspector presence & deltas
  const activeInspectorDisplayName = resolveCurrentAccountActorName(
    activeAccount,
    user
  );
  useEffect(() => {
    if (!authReady) return;
    const safeId = sanitizeId(report.id, 'insp');
    realtimeSync.joinReport(safeId, {
      sessionId: CLIENT_SESSION_ID,
      inspectorName: activeInspectorDisplayName,
      email: user?.email || '',
    });
  }, [authReady, report.id, activeInspectorDisplayName, user?.email]);

  // Live real-time listener on the currently open online report (WebSocket + Firestore multi-inspector sync)
  useEffect(() => {
    if (!authReady) return;

    const unsubscribe = subscribeToActiveReport(
      report.id,
      effectiveUid,
      user?.email,
      ({ collaboration, hasPendingWrites, rawData }) => {
        const prevCollab = activeCollaborationRef.current;
        const mergedCollab: ReportCollaborationInfo = prevCollab
          ? {
              ...collaboration,
              syncVersion: Math.max(
                prevCollab.syncVersion,
                collaboration.syncVersion
              ),
            }
          : collaboration;
        setActiveCollaboration(mergedCollab);

        if (hasPendingWrites) return;

        const remoteSessionId =
          typeof rawData.lastEditedBySessionId === 'string'
            ? rawData.lastEditedBySessionId
            : '';
        const isFromOtherSession =
          (remoteSessionId && remoteSessionId !== CLIENT_SESSION_ID) ||
          (!remoteSessionId &&
            Boolean(collaboration.lastEditedByUid) &&
            collaboration.lastEditedByUid !== effectiveUid);

        if (isFromOtherSession) {
          const editorLabel =
            collaboration.lastEditedByName ||
            collaboration.ownerName ||
            'Inspector';

          // Merge remote form updates in real time while preserving any actively typed local dirty fields
          const {
            merged: mergedLive,
            changed: liveChanged,
            changedItemNumbers,
            changedMeta,
            changedSignOffKeys,
          } = applyRemoteRawDataToReport(
            reportRef.current,
            rawData,
            dirtyFieldsRef.current
          );
          if (liveChanged) {
            lastHistorySnapshotRef.current.set(
              sanitizeId(mergedLive.id, 'insp'),
              mergedLive
            );
            reportRef.current = mergedLive;
            setReport(mergedLive);
            const updatedIso = mergedLive.updatedAt || new Date().toISOString();
            setLastSyncedAt(updatedIso);
            setRemoteUpdateNotice(null);

            if (changedItemNumbers.length > 0) {
              flashRemoteEditedItems(changedItemNumbers, editorLabel);
            }

            const summaryParts: string[] = [];
            if (changedItemNumbers.length === 1) {
              summaryParts.push(`Item #${changedItemNumbers[0]}`);
            } else if (changedItemNumbers.length > 1) {
              summaryParts.push(`${changedItemNumbers.length} checklist items`);
            }
            if (changedMeta) summaryParts.push('header details');
            if (changedSignOffKeys.length > 0) summaryParts.push('sign-off');

            const detailLabel =
              summaryParts.length > 0
                ? `updated ${summaryParts.join(' & ')}`
                : 'updated the checklist';
            setLastLiveActivity({
              editorName: editorLabel,
              summary: detailLabel,
              at: updatedIso,
            });
          }

          // If remote collaborator added or removed photos not already spliced by WS, fetch full report with photos
          const currentPhotoIds = new Set<string>();
          for (const resp of Object.values(mergedLive.responses)) {
            for (const ph of resp.photos) currentPhotoIds.add(ph.id);
          }
          const remotePhotoIds = collaboration.photoIds ?? [];
          const photoSetChanged =
            remotePhotoIds.length > 0 &&
            (remotePhotoIds.length !== currentPhotoIds.size ||
              remotePhotoIds.some((id) => !currentPhotoIds.has(id)));

          if (photoSetChanged) {
            void loadReportWithPhotosOnline(
              effectiveUid,
              report.id,
              user?.email
            )
              .then((fresh) => {
                if (!fresh || reportRef.current.id !== report.id) return;
                const currentSnap = reportRef.current;
                const { merged: withRemote } = applyRemoteRawDataToReport(
                  fresh.report,
                  rawData,
                  dirtyFieldsRef.current
                );
                // Preserve any in-flight local / uploading / error photos so live sync never drops them
                const mergedResponses = { ...withRemote.responses };
                for (const [numStr, currResp] of Object.entries(
                  currentSnap.responses
                )) {
                  const itemNum = Number(numStr);
                  const unsyncedLocal = currResp.photos.filter(
                    (ph) =>
                      ph.uploadState === 'uploading' ||
                      ph.uploadState === 'local' ||
                      ph.uploadState === 'error'
                  );
                  if (unsyncedLocal.length === 0) continue;
                  const targetResp =
                    mergedResponses[itemNum] ?? createEmptyResponse();
                  const existingIds = new Set(
                    targetResp.photos.map((p) => p.id)
                  );
                  const missingLocal = unsyncedLocal.filter(
                    (p) => !existingIds.has(p.id)
                  );
                  if (missingLocal.length > 0) {
                    mergedResponses[itemNum] = {
                      ...targetResp,
                      photos: [...targetResp.photos, ...missingLocal],
                    };
                  }
                }
                const withPhotos: InspectionReport = {
                  ...withRemote,
                  responses: mergedResponses,
                };
                reportRef.current = withPhotos;
                setReport(withPhotos);
              })
              .catch(() => undefined);
          }

          if (liveChanged) {
            const itemHint =
              changedItemNumbers.length === 1
                ? ` · Item #${changedItemNumbers[0]}`
                : changedItemNumbers.length > 1
                  ? ` · ${changedItemNumbers.length} items`
                  : '';
            showToast(`Live update from ${editorLabel}${itemHint}`);
          }
        }
      }
    );

    return () => unsubscribe();
  }, [authReady, effectiveUid, user?.email, report.id, flashRemoteEditedItems]);

  // Keep online Photo Vault synced from both report photos AND separate vault photos (never pruned on checklist delete)
  useEffect(() => {
    if (!authReady) {
      fetchedPhotoCountsRef.current.clear();
      setCloudPhotos([]);
      return;
    }

    let cancelled = false;
    const reportIds = cloudReports.map((r) => r.id);

    loadAllUserPhotosOnline(effectiveUid, reportIds)
      .then((records) => {
        if (cancelled) return;
        for (const r of cloudReports) {
          fetchedPhotoCountsRef.current.set(r.id, r.stats.photoCount);
        }
        setCloudPhotos((prev) => {
          const byId = new Map<string, StoredPhotoRecord>();
          for (const existing of prev) {
            byId.set(existing.id, existing);
          }
          for (const rec of records) {
            byId.set(rec.id, rec);
          }
          return Array.from(byId.values()).sort((a, b) =>
            (b.capturedAt || '').localeCompare(a.capturedAt || '')
          );
        });
      })
      .catch(() => {
        // Error already logged
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, effectiveUid, cloudReports]);

  // Automatically hydrate the most recently updated online report on startup when the local draft is completely untouched/blank
  useEffect(() => {
    if (
      !isHydrated ||
      !authReady ||
      autoHydratedLatestCloudReportRef.current ||
      pendingPublicReportId ||
      pendingShareLinkToken ||
      pendingDirectReportId ||
      hasUnsavedCloudChanges
    ) {
      return;
    }
    if (cloudReports.length === 0) return;

    const current = reportRef.current;
    const hasAnyLocalContent =
      Boolean(current.meta.storeLocation.trim()) ||
      Object.values(current.responses).some(
        (r) =>
          Boolean(r.complied) ||
          Boolean(r.deviation.trim()) ||
          Boolean(r.correctiveAction.trim()) ||
          r.photos.length > 0
      );

    if (hasAnyLocalContent) {
      autoHydratedLatestCloudReportRef.current = true;
      return;
    }

    const latestCloud = cloudReports[0];
    if (!latestCloud || latestCloud.id === current.id) {
      autoHydratedLatestCloudReportRef.current = true;
      return;
    }

    autoHydratedLatestCloudReportRef.current = true;
    let cancelled = false;
    void loadReportWithPhotosOnline(
      effectiveUid,
      latestCloud.id,
      user?.email
    )
      .then((loaded) => {
        if (cancelled || !loaded || hasUnsavedCloudChangesRef.current) return;
        lastHistorySnapshotRef.current.set(
          sanitizeId(loaded.report.id, 'insp'),
          loaded.report
        );
        reportRef.current = loaded.report;
        setReport(loaded.report);
        setActiveCollaboration(loaded.collaboration);
        setHasUnsavedCloudChanges(false);
        setLastSyncedAt(loaded.report.updatedAt || new Date().toISOString());
        setRemoteUpdateNotice(null);
        resetDirtyTracker();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [
    isHydrated,
    authReady,
    cloudReports,
    effectiveUid,
    user?.email,
    pendingPublicReportId,
    pendingShareLinkToken,
    pendingDirectReportId,
    hasUnsavedCloudChanges,
  ]);

  const autoPromotedLocalReportIdsRef = useRef<Set<string>>(new Set());

  // Automatically promote any local-only reports into the Public Cloud so every report across
  // all devices is available in the Public Cloud (both run.app and github.io)
  useEffect(() => {
    if (!isHydrated || !authReady || isNetworkOffline) return;

    const cloudIdSet = new Set(
      cloudReports.map((r) => sanitizeId(r.id, 'insp'))
    );
    const candidates: InspectionReport[] = [];

    for (const localRep of localReports) {
      const safeId = sanitizeId(localRep.id, 'insp');
      if (
        !cloudIdSet.has(safeId) &&
        !autoPromotedLocalReportIdsRef.current.has(safeId)
      ) {
        candidates.push(localRep);
      }
    }

    const activeRep = reportRef.current;
    const safeActiveId = sanitizeId(activeRep.id, 'insp');
    const activeHasContent =
      Boolean(activeRep.meta.storeLocation.trim()) ||
      Object.values(activeRep.responses).some(
        (r) =>
          Boolean(r.complied) ||
          Boolean(r.deviation.trim()) ||
          Boolean(r.correctiveAction.trim()) ||
          r.photos.length > 0
      );
    if (
      activeHasContent &&
      !cloudIdSet.has(safeActiveId) &&
      !autoPromotedLocalReportIdsRef.current.has(safeActiveId) &&
      !candidates.some((c) => sanitizeId(c.id, 'insp') === safeActiveId)
    ) {
      candidates.push(activeRep);
    }

    if (candidates.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const candidate of candidates) {
        if (cancelled) break;
        const safeId = sanitizeId(candidate.id, 'insp');
        autoPromotedLocalReportIdsRef.current.add(safeId);
        try {
          await saveReportOnline(effectiveUid, candidate, {
            actorName:
              candidate.meta.inspectedBy.trim() ||
              resolveCurrentAccountActorName(activeAccount, user),
            reportOwnerId: effectiveUid,
            nextSyncVersion: 1,
          });
        } catch {
          autoPromotedLocalReportIdsRef.current.delete(safeId);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isHydrated,
    authReady,
    isNetworkOffline,
    localReports,
    cloudReports,
    effectiveUid,
    activeAccount,
    user,
  ]);

  // Hydrate active draft, saved snapshots, photo vault & durable sync state on startup
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      const [draft, history, photos, syncState] = await Promise.all([
        loadActiveDraftFromDb(),
        loadSavedReportsFromDb(),
        loadAllStoredPhotosFromDb(),
        loadDraftSyncStateFromDb(),
      ]);
      if (cancelled) return;
      const normalizeHydratedReport = (rep: InspectionReport): InspectionReport => {
        let changed = false;
        const nextResponses = { ...rep.responses };
        for (const [k, resp] of Object.entries(rep.responses)) {
          if (resp.photos.some((ph) => ph.uploadState === 'uploading')) {
            changed = true;
            nextResponses[Number(k)] = {
              ...resp,
              photos: resp.photos.map((ph) =>
                ph.uploadState === 'uploading'
                  ? {
                      ...ph,
                      uploadState: 'local' as const,
                      uploadError: undefined,
                      uploadErrorCode: undefined,
                    }
                  : ph
              ),
            };
          }
        }
        return changed ? { ...rep, responses: nextResponses } : rep;
      };

      const cleanDraft = normalizeHydratedReport(draft);
      const cleanHistory = history.map(normalizeHydratedReport);

      lastHistorySnapshotRef.current.set(sanitizeId(cleanDraft.id, 'insp'), cleanDraft);
      setReport(cleanDraft);
      setLocalReports(cleanHistory);
      setLocalPhotos(photos);

      if (syncState && syncState.reportId === cleanDraft.id) {
        if (syncState.lastSyncedAt) {
          setLastSyncedAt(syncState.lastSyncedAt);
        }
        if (syncState.hasUnsavedCloudChanges) {
          setHasUnsavedCloudChanges(true);
          dirtyFieldsRef.current = {
            full:
              syncState.dirtyFull ||
              (!syncState.dirtyMeta &&
                syncState.dirtyItemNumbers.length === 0 &&
                syncState.dirtySignOffKeys.length === 0 &&
                syncState.dirtyPhotoIds.length === 0),
            meta: syncState.dirtyMeta,
            items: new Set(syncState.dirtyItemNumbers),
            signOffKeys: new Set(syncState.dirtySignOffKeys),
            photoIds: new Set(syncState.dirtyPhotoIds),
          };
        }
      }
      setIsHydrated(true);
    }
    hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  const flushLocalDraftNow = useCallback(async (targetReport: InspectionReport) => {
    void recordChecklistHistorySnapshot(targetReport, 'autosave');
    try {
      const hasExistingSnapshot = localReportsRef.current.some(
        (r) => r.id === targetReport.id
      );
      await saveActiveDraftToDb(targetReport);
      if (hasExistingSnapshot) {
        await saveReportSnapshotToDb(targetReport);
        setLocalReports((prev) => {
          const idx = prev.findIndex((r) => r.id === targetReport.id);
          if (idx === -1) return prev;
          const next = [...prev];
          next[idx] = targetReport;
          return next;
        });
      }
      persistActiveSyncState({ reportId: targetReport.id });
      const allPhotos = await loadAllStoredPhotosFromDb();
      setLocalPhotos(allPhotos);
    } catch (err) {
      if (isLocalStorageQuotaError(err)) {
        setStorageWarning(
          'Device storage is full — delete old snapshots or export backups to avoid losing edits.'
        );
      }
    }
  }, [persistActiveSyncState, recordChecklistHistorySnapshot]);

  // Auto-save active draft to IndexedDB for instant offline safety
  useEffect(() => {
    if (!isHydrated) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushLocalDraftNow(report);
    }, 240);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [report, isHydrated, flushLocalDraftNow]);

  // Keep durable sync metadata aligned whenever report identity, unsaved status, or sync timestamp changes
  useEffect(() => {
    if (!isHydrated) return;
    persistActiveSyncState({
      reportId: report.id,
      hasUnsavedCloudChanges,
      lastSyncedAt,
    });
  }, [
    isHydrated,
    report.id,
    report.updatedAt,
    hasUnsavedCloudChanges,
    lastSyncedAt,
    persistActiveSyncState,
  ]);

  const handleToggleAutoSave = (enabled: boolean) => {
    setAutoSaveEnabled(enabled);
    try {
      localStorage.setItem('iqaf005_autosave_enabled', String(enabled));
    } catch {
      // ignore storage errors
    }
    if (!enabled && autosaveRetryTimerRef.current) {
      window.clearTimeout(autosaveRetryTimerRef.current);
      autosaveRetryTimerRef.current = null;
    }
    showToast(enabled ? 'Auto-save enabled' : 'Auto-save paused');
  };

  const handleToggleHdUploads = (enabled: boolean) => {
    setHdUploadsEnabled(enabled);
    setHdUploadsPreference(enabled);
    showToast(
      enabled
        ? 'HD photo uploads enabled (up to 1920px)'
        : 'Standard photo uploads enabled (up to 1280px)'
    );
  };

  const runCloudAutosave = async (targetUser?: User | null) => {
    if (
      isSavingOnline ||
      activeCollaborationRef.current?.accessRole === 'viewer' ||
      (typeof navigator !== 'undefined' && !navigator.onLine)
    ) {
      return;
    }

    if (autoSaveInFlightRef.current) {
      pendingAutosaveFollowUpRef.current = true;
      return;
    }

    if (autosaveRetryTimerRef.current) {
      window.clearTimeout(autosaveRetryTimerRef.current);
      autosaveRetryTimerRef.current = null;
    }

    const activeUser = targetUser !== undefined ? targetUser : userRef.current;
    const activeUid = activeUser?.uid || effectiveUidRef.current;
    const saveVersion = editVersionRef.current;
    const snapshot: InspectionReport = {
      ...reportRef.current,
      updatedAt: new Date().toISOString(),
    };
    const collab = activeCollaborationRef.current;
    const isOwner = !collab || collab.ownerId === activeUid;
    const nextSyncVersion = (collab?.syncVersion ?? 0) + 1;
    const actorName = resolveCurrentAccountActorName(
      activeAccountRef.current,
      activeUser
    );

    // Record granular history entry synchronously against latest snapshot before awaiting network
    void recordChecklistHistorySnapshot(snapshot, 'autosave', { actorName });

    const dirtySnap: ReportDirtyDelta = {
      full:
        dirtyFieldsRef.current.full ||
        (!dirtyFieldsRef.current.meta &&
          dirtyFieldsRef.current.items.size === 0 &&
          dirtyFieldsRef.current.signOffKeys.size === 0 &&
          dirtyFieldsRef.current.photoIds.size === 0),
      meta: dirtyFieldsRef.current.meta,
      itemNumbers: Array.from(dirtyFieldsRef.current.items),
      signOffKeys: Array.from(dirtyFieldsRef.current.signOffKeys),
      photoIds: Array.from(dirtyFieldsRef.current.photoIds),
    };

    autoSaveInFlightRef.current = true;
    setIsAutoSaving(true);

    try {
      const saved = await autosaveReportDocumentOnline(
        activeUid,
        snapshot,
        {
          actorName,
          isOwner,
          nextSyncVersion,
          dirty: dirtySnap,
        }
      );

      const didForkId = saved.reportId !== snapshot.id;
      const persistedSnapshot: InspectionReport = didForkId
        ? { ...snapshot, id: saved.reportId }
        : snapshot;

      if (didForkId && reportRef.current.id === snapshot.id) {
        const migratedReport: InspectionReport = {
          ...reportRef.current,
          id: saved.reportId,
        };
        reportRef.current = migratedReport;
        setReport(migratedReport);
        void saveActiveDraftToDb(migratedReport).catch(() => undefined);
        void deleteSavedReportFromDb(snapshot.id).catch(() => undefined);
      }

      void saveReportSnapshotToDb(persistedSnapshot)
        .then(() =>
          setLocalReports((prev) => {
            const filtered = prev.filter(
              (r) => r.id !== snapshot.id && r.id !== persistedSnapshot.id
            );
            return [persistedSnapshot, ...filtered];
          })
        )
        .catch((err) => {
          if (isLocalStorageQuotaError(err)) {
            setStorageWarning(
              'Device storage is nearly full — cloud copy succeeded, consider clearing old local snapshots.'
            );
          }
        });

      const syncedIso = new Date().toISOString();
      setLastSyncedAt(syncedIso);
      setLastCloudSaveError(null);
      setActiveCollaboration((prev) =>
        prev
          ? {
              ...prev,
              syncVersion: saved.syncVersion,
              lastEditedByUid: activeUid,
              lastEditedByName: actorName,
            }
          : prev
      );
      if (editVersionRef.current === saveVersion) {
        setHasUnsavedCloudChanges(false);
        resetDirtyTracker();
        persistActiveSyncState({
          reportId: persistedSnapshot.id,
          hasUnsavedCloudChanges: false,
          lastSyncedAt: syncedIso,
        });
      } else {
        pendingAutosaveFollowUpRef.current = true;
        persistActiveSyncState({
          reportId: persistedSnapshot.id,
          lastSyncedAt: syncedIso,
        });
      }

      if (didForkId) {
        lastHistorySnapshotRef.current.set(
          sanitizeId(persistedSnapshot.id, 'insp'),
          persistedSnapshot
        );
      }

      // If any local/failed photos remain on this report or saved local reports while online, kick off background sync
      const hasPendingPhotos =
        Object.values(persistedSnapshot.responses).some((r) =>
          r.photos.some(
            (ph) => ph.uploadState === 'local' || ph.uploadState === 'error'
          )
        ) ||
        localReportsRef.current.some((rep) =>
          Object.values(rep.responses).some((r) =>
            r.photos.some(
              (ph) => ph.uploadState === 'local' || ph.uploadState === 'error'
            )
          )
        );
      if (hasPendingPhotos) {
        void backgroundSyncServiceRef.current?.triggerSync('scheduled');
      }
    } catch (err) {
      const details = extractFirebaseErrorDetails(err);
      console.warn('[AutoSave] Deferred cloud autosave:', {
        code: details.code,
        message: details.rawMessage,
      });
      setLastCloudSaveError({
        code: details.code,
        summary: details.friendlySummary,
        detail: details.rawMessage,
        at: new Date().toISOString(),
      });
      if (
        details.code === 'resource-exhausted' ||
        details.code === 'storage/quota-exceeded'
      ) {
        setStorageWarning(
          'Daily Firestore quota reached — auto-save paused online while edits stay saved locally.'
        );
      } else if (
        autoSaveEnabledRef.current &&
        hasUnsavedCloudChangesRef.current &&
        (typeof navigator === 'undefined' || navigator.onLine) &&
        !autosaveRetryTimerRef.current
      ) {
        // Schedule automatic retry after transient network/Firestore errors
        autosaveRetryTimerRef.current = window.setTimeout(() => {
          autosaveRetryTimerRef.current = null;
          if (
            autoSaveEnabledRef.current &&
            hasUnsavedCloudChangesRef.current &&
            (typeof navigator === 'undefined' || navigator.onLine)
          ) {
            void runCloudAutosave(userRef.current);
          }
        }, 12_000);
      }
    } finally {
      autoSaveInFlightRef.current = false;
      setIsAutoSaving(false);

      if (pendingAutosaveFollowUpRef.current) {
        pendingAutosaveFollowUpRef.current = false;
        if (
          autoSaveEnabledRef.current &&
          hasUnsavedCloudChangesRef.current &&
          (typeof navigator === 'undefined' || navigator.onLine)
        ) {
          window.setTimeout(() => {
            if (
              autoSaveEnabledRef.current &&
              hasUnsavedCloudChangesRef.current
            ) {
              void runCloudAutosave(userRef.current);
            }
          }, 150);
        }
      }
    }
  };

  // Clear pending autosave retry timer on unmount
  useEffect(() => {
    return () => {
      if (autosaveRetryTimerRef.current) {
        window.clearTimeout(autosaveRetryTimerRef.current);
        autosaveRetryTimerRef.current = null;
      }
    };
  }, []);

  // Two-tier real-time online autosave: 60ms instant push for clicks/toggles, 220ms for typing
  useEffect(() => {
    if (
      !isHydrated ||
      !authReady ||
      !autoSaveEnabled ||
      !hasUnsavedCloudChanges ||
      isSavingOnline ||
      isReadOnlyViewer
    ) {
      return;
    }

    if (cloudAutosaveTimerRef.current) {
      window.clearTimeout(cloudAutosaveTimerRef.current);
    }

    const delayMs = saveUrgencyRef.current === 'instant' ? 60 : 220;
    cloudAutosaveTimerRef.current = window.setTimeout(() => {
      cloudAutosaveTimerRef.current = null;
      void runCloudAutosave(user);
    }, delayMs);

    return () => {
      if (cloudAutosaveTimerRef.current) {
        window.clearTimeout(cloudAutosaveTimerRef.current);
        cloudAutosaveTimerRef.current = null;
      }
    };
  }, [
    report,
    hasUnsavedCloudChanges,
    autoSaveEnabled,
    isHydrated,
    authReady,
    user,
    effectiveUid,
    isSavingOnline,
    isReadOnlyViewer,
  ]);

  // Flush pending local IndexedDB draft & pending cloud autosave on tab hide / pagehide / reconnect
  useEffect(() => {
    if (!isHydrated) return;

    const flushAllPendingSaves = () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        void flushLocalDraftNow(reportRef.current);
      }
      if (
        autoSaveEnabled &&
        hasUnsavedCloudChangesRef.current &&
        !isSavingOnline &&
        activeCollaborationRef.current?.accessRole !== 'viewer'
      ) {
        if (cloudAutosaveTimerRef.current) {
          window.clearTimeout(cloudAutosaveTimerRef.current);
          cloudAutosaveTimerRef.current = null;
        }
        void runCloudAutosave(userRef.current);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAllPendingSaves();
      }
    };

    const handlePageHide = () => {
      flushAllPendingSaves();
    };

    const handleWindowOnlineFlush = () => {
      if (
        autoSaveEnabled &&
        hasUnsavedCloudChangesRef.current &&
        !isSavingOnline
      ) {
        window.setTimeout(() => {
          if (hasUnsavedCloudChangesRef.current) {
            void runCloudAutosave(userRef.current);
          }
        }, 700);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasUploadingPhotos = Object.values(reportRef.current.responses).some(
        (r) => r.photos.some((p) => p.uploadState === 'uploading')
      );
      if (hasUploadingPhotos || isSavingOnline || autoSaveInFlightRef.current) {
        flushAllPendingSaves();
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleWindowOnlineFlush);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleWindowOnlineFlush);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isHydrated, autoSaveEnabled, isSavingOnline, flushLocalDraftNow]);

  // Combine online cloud photos and local photos (cloud takes priority on matching IDs)
  const combinedStoredPhotos = useMemo(() => {
    const map = new Map<string, StoredPhotoRecord>();
    for (const p of localPhotos) map.set(p.id, p);
    for (const p of cloudPhotos) map.set(p.id, p);
    return Array.from(map.values()).sort((a, b) =>
      (b.capturedAt || '').localeCompare(a.capturedAt || '')
    );
  }, [localPhotos, cloudPhotos]);

  // Live metrics across all 67 items
  const metrics = useMemo(() => {
    let answered = 0;
    let yes = 0;
    let no = 0;
    let na = 0;
    let totalPhotos = 0;
    let missingNoDetails = 0;

    const bySection: Record<
      string,
      { total: number; answered: number; no: number; photos: number }
    > = {};

    for (const section of CHECKLIST_SECTIONS) {
      let sAnswered = 0;
      let sNo = 0;
      let sPhotos = 0;

      for (const item of section.items) {
        const resp = report.responses[item.number] ?? createEmptyResponse();
        if (resp.complied) {
          answered++;
          sAnswered++;
        }
        if (resp.complied === 'Yes') yes++;
        if (resp.complied === 'No') {
          no++;
          sNo++;
          if (!resp.deviation.trim() || !resp.correctiveAction.trim()) {
            missingNoDetails++;
          }
        }
        if (resp.complied === 'N/A') na++;
        totalPhotos += resp.photos.length;
        sPhotos += resp.photos.length;
      }

      bySection[section.code] = {
        total: section.items.length,
        answered: sAnswered,
        no: sNo,
        photos: sPhotos,
      };
    }

    const applicable = yes + no;
    const complianceRate =
      applicable > 0 ? Math.round((yes / applicable) * 100) : null;
    const percent = Math.round((answered / TOTAL_ITEMS_COUNT) * 100);
    return {
      answered,
      yes,
      no,
      na,
      unanswered: TOTAL_ITEMS_COUNT - answered,
      totalPhotos,
      missingNoDetails,
      percent,
      complianceRate,
      bySection,
    };
  }, [report.responses]);

  const indexedPhotos = useMemo(() => collectIndexedPhotos(report), [report]);

  const photoSyncCounts = useMemo(() => {
    let uploading = 0;
    let failed = 0;
    let localOnly = 0;
    for (const entry of indexedPhotos) {
      if (entry.photo.uploadState === 'uploading') uploading++;
      else if (entry.photo.uploadState === 'error') failed++;
      else if (entry.photo.uploadState === 'local') localOnly++;
    }
    return { uploading, failed, localOnly };
  }, [indexedPhotos]);

  const otherReportsPendingPhotoCount = useMemo(() => {
    let count = 0;
    for (const rep of localReports) {
      if (rep.id === report.id) continue;
      const sharedSummary = sharedReports.find((r) => r.id === rep.id);
      if (sharedSummary && sharedSummary.accessRole === 'viewer') continue;
      for (const resp of Object.values(rep.responses)) {
        for (const ph of resp.photos) {
          if (ph.uploadState === 'local' || ph.uploadState === 'error') {
            count++;
          }
        }
      }
    }
    return count;
  }, [localReports, report.id, sharedReports]);

  const totalUniqueStoredPhotos = useMemo(() => {
    const ids = new Set<string>(combinedStoredPhotos.map((p) => p.id));
    for (const p of indexedPhotos) {
      ids.add(p.photo.id);
    }
    return ids.size;
  }, [combinedStoredPhotos, indexedPhotos]);

  const mutateReport = (
    updater: (prev: InspectionReport) => InspectionReport,
    dirty?: {
      full?: boolean;
      meta?: boolean;
      itemNumber?: number;
      signOffKey?: SignOffRoleKey;
      photoId?: string;
      urgent?: boolean;
    }
  ) => {
    if (activeCollaborationRef.current?.accessRole === 'viewer') {
      showToast('View-only shared report — click Duplicate to make your own editable copy');
      return;
    }
    saveUrgencyRef.current = dirty?.urgent ? 'instant' : 'typing';
    if (!dirty || dirty.full) {
      dirtyFieldsRef.current.full = true;
    } else {
      if (dirty.meta) dirtyFieldsRef.current.meta = true;
      if (typeof dirty.itemNumber === 'number') {
        dirtyFieldsRef.current.items.add(dirty.itemNumber);
      }
      if (dirty.signOffKey) {
        dirtyFieldsRef.current.signOffKeys.add(dirty.signOffKey);
      }
      if (dirty.photoId) {
        dirtyFieldsRef.current.photoIds.add(dirty.photoId);
      }
    }
    editVersionRef.current += 1;
    setReport((prev) => updater(prev));
    setHasUnsavedCloudChanges(true);
  };

  // Combined index of all known reports (cloud + shared + local) for automatic per-branch numbering
  const allKnownReportRecords = useMemo<ReportSequenceRecord[]>(
    () => [
      ...cloudReports.map((r) => ({
        id: r.id,
        storeLocation: r.storeLocation,
        dateOfInspection: r.dateOfInspection,
        reportSequence: r.reportSequence,
        createdAt: r.createdAtIso,
        updatedAt: r.updatedAtIso,
      })),
      ...sharedReports.map((r) => ({
        id: r.id,
        storeLocation: r.storeLocation,
        dateOfInspection: r.dateOfInspection,
        reportSequence: r.reportSequence,
        createdAt: r.createdAtIso,
        updatedAt: r.updatedAtIso,
      })),
      ...localReports.map((r) => ({
        id: r.id,
        storeLocation: r.meta.storeLocation,
        dateOfInspection: r.meta.dateOfInspection,
        reportSequence: r.meta.reportSequence,
        updatedAt: r.updatedAt,
      })),
    ],
    [cloudReports, sharedReports, localReports]
  );

  const resolvedSequenceMap = useMemo(
    () => resolveReportSequenceMap(allKnownReportRecords),
    [allKnownReportRecords]
  );

  const withResolvedSequence = useCallback(
    (entry: InspectionReport): InspectionReport => {
      if (
        typeof entry.meta.reportSequence === 'number' &&
        Number.isFinite(entry.meta.reportSequence) &&
        entry.meta.reportSequence >= 1
      ) {
        return entry;
      }
      const resolved =
        resolvedSequenceMap.get(entry.id) ??
        computeNextBranchReportSequence(
          entry.meta.storeLocation,
          entry.meta.dateOfInspection,
          allKnownReportRecords,
          entry.id
        );
      return {
        ...entry,
        meta: {
          ...entry.meta,
          reportSequence: resolved,
        },
      };
    },
    [resolvedSequenceMap, allKnownReportRecords]
  );

  const updateMeta = <K extends keyof InspectionReport['meta']>(
    key: K,
    value: InspectionReport['meta'][K]
  ) => {
    mutateReport(
      (prev) => {
        const nextMeta: InspectionReport['meta'] = { ...prev.meta, [key]: value };
        if (
          key === 'dateOfInspection' &&
          typeof value === 'string' &&
          prev.meta.storeLocation.trim() &&
          getInspectionShortYear(value) !==
            getInspectionShortYear(prev.meta.dateOfInspection)
        ) {
          nextMeta.reportSequence = computeNextBranchReportSequence(
            prev.meta.storeLocation,
            value,
            allKnownReportRecords,
            prev.id
          );
        }
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          meta: nextMeta,
        };
      },
      { meta: true }
    );
  };

  const handleSelectBranch = (selectedValue: string) => {
    if (selectedValue === CUSTOM_BRANCH_OPTION) {
      setCustomBranchForReportId(report.id);
      if (isPresetBranch(report.meta.storeLocation)) {
        mutateReport(
          (prev) => ({
            ...prev,
            updatedAt: new Date().toISOString(),
            meta: {
              ...prev.meta,
              storeLocation: '',
              reportSequence: 1,
            },
          }),
          { meta: true }
        );
      }
      return;
    }

    setCustomBranchForReportId(null);
    mutateReport(
      (prev) => {
        const nextSeq = computeNextBranchReportSequence(
          selectedValue,
          prev.meta.dateOfInspection,
          allKnownReportRecords,
          prev.id
        );
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          meta: {
            ...prev.meta,
            storeLocation: selectedValue,
            reportSequence: nextSeq,
          },
        };
      },
      { meta: true }
    );
  };

  const handleCustomBranchChange = (customValue: string) => {
    mutateReport(
      (prev) => {
        const nextSeq = computeNextBranchReportSequence(
          customValue,
          prev.meta.dateOfInspection,
          allKnownReportRecords,
          prev.id
        );
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          meta: {
            ...prev.meta,
            storeLocation: customValue,
            reportSequence: nextSeq,
          },
        };
      },
      { meta: true }
    );
  };

  const updateItemResponse = (itemNumber: number, next: ItemResponse) => {
    const prevResp = reportRef.current.responses[itemNumber];
    const statusChanged = !prevResp || prevResp.complied !== next.complied;
    mutateReport(
      (prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        responses: {
          ...prev.responses,
          [itemNumber]: next,
        },
      }),
      { itemNumber, urgent: statusChanged }
    );
  };

  const openCameraForItem = (itemNumber: number) => {
    const itemDef = ALL_CHECKLIST_ITEMS.find((it) => it.number === itemNumber);
    setCameraTarget({
      itemNumber,
      itemText: itemDef?.text ?? `Checklist Item #${itemNumber}`,
    });
  };

  const patchPhotoUploadFields = (
    itemNumber: number,
    photoId: string,
    patch: Partial<PhotoProof>,
    expectedReportIds?: string[],
    nextReportId?: string
  ) => {
    const applyPatch = (prev: InspectionReport): InspectionReport => {
      if (
        expectedReportIds &&
        expectedReportIds.length > 0 &&
        !expectedReportIds.includes(prev.id)
      ) {
        return prev;
      }
      const current = prev.responses[itemNumber];
      if (!current) return prev;
      const targetId = patch.id ?? photoId;
      let matched = false;
      const nextPhotos = current.photos.map((p) => {
        if (p.id === photoId || p.id === targetId) {
          matched = true;
          return { ...p, ...patch };
        }
        return p;
      });
      if (!matched) return prev;
      return {
        ...prev,
        id: nextReportId ?? prev.id,
        responses: {
          ...prev.responses,
          [itemNumber]: {
            ...current,
            photos: nextPhotos,
          },
        },
      };
    };

    // Keep reportRef synchronously up to date so immediate retries never read stale error state
    reportRef.current = applyPatch(reportRef.current);
    setReport((prev) => applyPatch(prev));
  };

  const uploadSinglePhotoTask = async (
    activeUser: User | null,
    snapshotReport: InspectionReport,
    itemNumber: number,
    photo: PhotoProof
  ): Promise<boolean> => {
    const activeUid = activeUser?.uid || effectiveUidRef.current;
    const MAX_ATTEMPTS = 3;
    const RETRY_DELAYS_MS = [700, 1800];
    const runToken = (uploadRunTokensRef.current.get(photo.id) ?? 0) + 1;
    uploadRunTokensRef.current.set(photo.id, runToken);

    const isStaleRun = () =>
      uploadRunTokensRef.current.get(photo.id) !== runToken;

    const payloadBytes = photo.dataUrl ? photo.dataUrl.length : 0;
    const attemptLogs: PhotoUploadAttemptLog[] = [];
    let lastErr: unknown = null;

    // Guarantee uploadState cleanly resets to 'uploading' and clears previous error fields
    // at the start of every initial upload and retry attempt.
    patchPhotoUploadFields(
      itemNumber,
      photo.id,
      {
        uploadState: 'uploading',
        uploadError: undefined,
        uploadErrorCode: undefined,
      },
      [snapshotReport.id]
    );
    setUploadDiagnostics((prev) =>
      prev.map((d) =>
        d.photoId === photo.id ? { ...d, retrying: true } : d
      )
    );

    console.info('[PhotoUpload] Starting upload task', {
      runToken,
      photoId: photo.id,
      itemNumber,
      reportId: snapshotReport.id,
      fileName: photo.fileName,
      payloadBytes,
      uid: activeUid,
      emailVerified: activeUser?.emailVerified ?? null,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    });

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (isStaleRun()) {
        console.info('[PhotoUpload] Superseded by newer retry run; exiting', {
          runToken,
          photoId: photo.id,
        });
        return false;
      }

      if (attempt > 0) {
        // Re-assert clean uploading state on each automatic retry attempt
        patchPhotoUploadFields(
          itemNumber,
          photo.id,
          {
            uploadState: 'uploading',
            uploadError: undefined,
            uploadErrorCode: undefined,
          },
          [snapshotReport.id]
        );
        console.info('[PhotoUpload] Retrying photo upload automatically', {
          runToken,
          photoId: photo.id,
          itemNumber,
          attempt: attempt + 1,
          maxAttempts: MAX_ATTEMPTS,
        });
      }

      const attemptStart =
        typeof performance !== 'undefined' ? performance.now() : Date.now();

      try {
        const result = await uploadSinglePhotoImmediatelyOnline(
          activeUid,
          reportRef.current.id === snapshotReport.id
            ? reportRef.current
            : snapshotReport,
          itemNumber,
          photo,
          {
            reportOwnerId: activeCollaborationRef.current?.ownerId || activeUid,
            actorName: resolveCurrentAccountActorName(
              activeAccountRef.current,
              activeUser
            ),
          }
        );

        if (isStaleRun()) {
          return true;
        }

        const durationMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
            attemptStart
        );
        console.info('[PhotoUpload] Upload succeeded', {
          runToken,
          photoId: result.photoId,
          reportId: result.reportId,
          itemNumber,
          attempt: attempt + 1,
          durationMs,
        });

        patchPhotoUploadFields(
          itemNumber,
          photo.id,
          {
            id: result.photoId,
            dataUrl: result.safeDataUrl,
            uploadState: 'synced',
            uploadError: undefined,
            uploadErrorCode: undefined,
          },
          [snapshotReport.id, result.reportId],
          result.reportId
        );

        setUploadDiagnostics((prev) => {
          const next = prev.filter(
            (d) => d.photoId !== photo.id && d.photoId !== result.photoId
          );
          if (next.length === 0) {
            setDiagnosticsOverlayOpen(false);
          }
          return next;
        });

        setCloudPhotos((prev) => {
          const filtered = prev.filter((p) => p.id !== result.storedRecord.id);
          return [result.storedRecord, ...filtered];
        });
        setLocalPhotos((prev) => {
          const exists = prev.some(
            (p) => p.id === photo.id || p.id === result.photoId
          );
          if (!exists) return [result.storedRecord, ...prev];
          return prev.map((p) =>
            p.id === photo.id || p.id === result.photoId
              ? { ...p, ...result.storedRecord }
              : p
          );
        });
        const latestReport = reportRef.current;
        void saveActiveDraftToDb(latestReport).catch(() => undefined);
        if (result.reportId !== snapshotReport.id) {
          void deleteSavedReportFromDb(snapshotReport.id).catch(() => undefined);
        }
        void saveReportSnapshotToDb(latestReport)
          .then(() => {
            setLocalReports((prev) => {
              const filtered = prev.filter(
                (r) => r.id !== latestReport.id && r.id !== snapshotReport.id
              );
              return [latestReport, ...filtered];
            });
          })
          .catch(() => undefined);
        const syncedIso = new Date().toISOString();
        setLastSyncedAt(syncedIso);
        persistActiveSyncState({
          reportId: latestReport.id,
          lastSyncedAt: syncedIso,
        });
        return true;
      } catch (err) {
        lastErr = err;
        const durationMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
            attemptStart
        );
        const extracted = extractFirebaseErrorDetails(err);
        attemptLogs.push({
          attempt: attempt + 1,
          timestamp: new Date().toISOString(),
          durationMs,
          errorCode: extracted.code,
          message: extracted.rawMessage,
        });

        console.warn('[PhotoUpload] Attempt failed', {
          runToken,
          photoId: photo.id,
          itemNumber,
          attempt: attempt + 1,
          maxAttempts: MAX_ATTEMPTS,
          durationMs,
          errorCode: extracted.code,
          operationType: extracted.operationType,
          path: extracted.path,
          retryable: extracted.retryable,
          rawMessage: extracted.rawMessage,
        });

        if (!extracted.retryable || attempt >= MAX_ATTEMPTS - 1) {
          break;
        }
        const delayMs = RETRY_DELAYS_MS[attempt] ?? 1500;
        await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      }
    }

    if (isStaleRun()) {
      return false;
    }

    const currentAccount = activeAccountRef.current;
    const finalDetails = extractFirebaseErrorDetails(lastErr);
    const diagnosticEntry: PhotoUploadDiagnostic = {
      id: `${photo.id}-${Date.now()}`,
      photoId: photo.id,
      reportId: snapshotReport.id,
      itemNumber,
      fileName: photo.fileName || `item-${itemNumber}.jpg`,
      timestamp: new Date().toISOString(),
      errorCode: finalDetails.code,
      friendlySummary: finalDetails.friendlySummary,
      guidance: finalDetails.guidance,
      rawMessage: finalDetails.rawMessage,
      operationType: finalDetails.operationType,
      path:
        finalDetails.path ||
        `reports/${sanitizeId(snapshotReport.id, 'insp')}/photos/${sanitizeId(photo.id, 'ph')}`,
      payloadBytes,
      attempts: attemptLogs.length,
      attemptLogs,
      authState: {
        signedIn: Boolean(activeUser || currentAccount || activeUid),
        uid: activeUid,
        email:
          activeUser?.email ||
          (currentAccount
            ? `${currentAccount.username} (${currentAccount.inspectorName})`
            : null),
        emailVerified: activeUser
          ? activeUser.emailVerified
          : Boolean(currentAccount || activeUid),
      },
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      retrying: false,
    };

    console.groupCollapsed(
      `[PhotoUpload] FAILED (${finalDetails.code}) · Item #${itemNumber} · ${photo.id}`
    );
    console.error('Diagnostic summary:', diagnosticEntry);
    console.error('Last raw error:', lastErr);
    console.groupEnd();

    if (
      finalDetails.code === 'resource-exhausted' ||
      finalDetails.code === 'storage/quota-exceeded'
    ) {
      setStorageWarning(
        `Firebase quota exceeded (${finalDetails.code}). Photo remains saved locally on this device.`
      );
    }

    const isOfflineFailure =
      typeof navigator !== 'undefined' && !navigator.onLine;
    if (isOfflineFailure) {
      patchPhotoUploadFields(
        itemNumber,
        photo.id,
        {
          uploadState: 'local',
          uploadError: undefined,
          uploadErrorCode: undefined,
        },
        [snapshotReport.id]
      );
      void saveActiveDraftToDb(reportRef.current).catch(() => undefined);
      void saveReportSnapshotToDb(reportRef.current).catch(() => undefined);
      return false;
    }

    patchPhotoUploadFields(
      itemNumber,
      photo.id,
      {
        uploadState: 'error',
        uploadError: finalDetails.friendlySummary,
        uploadErrorCode: finalDetails.code,
      },
      [snapshotReport.id]
    );
    void saveActiveDraftToDb(reportRef.current).catch(() => undefined);
    void saveReportSnapshotToDb(reportRef.current).catch(() => undefined);

    setUploadDiagnostics((prev) => [
      diagnosticEntry,
      ...prev.filter((d) => d.photoId !== photo.id),
    ]);
    setDiagnosticsOverlayOpen(true);

    return false;
  };

  const attachPhotosToItem = (itemNumber: number, newPhotos: PhotoProof[]) => {
    if (newPhotos.length === 0) return;
    if (activeCollaborationRef.current?.accessRole === 'viewer') {
      showToast('View-only shared report — duplicate to attach photos');
      return;
    }

    const activeUser = user;
    const isOnlineNow =
      typeof navigator === 'undefined' ? true : navigator.onLine;
    const shouldUploadNow = isOnlineNow;

    const preparedPhotos: PhotoProof[] = newPhotos.map((ph) => ({
      ...ph,
      id: sanitizeId(ph.id, 'ph'),
      uploadState: shouldUploadNow ? 'uploading' : 'local',
      uploadError: undefined,
      uploadErrorCode: undefined,
    }));

    const prevReport = reportRef.current;
    const current = prevReport.responses[itemNumber] ?? createEmptyResponse();
    const nextReport: InspectionReport = {
      ...prevReport,
      id: sanitizeId(prevReport.id, 'insp'),
      updatedAt: new Date().toISOString(),
      responses: {
        ...prevReport.responses,
        [itemNumber]: {
          ...current,
          photos: [...current.photos, ...preparedPhotos],
        },
      },
    };

    reportRef.current = nextReport;
    setReport(nextReport);
    void recordChecklistHistorySnapshot(nextReport, 'autosave');

    // Immediately auto-save BOTH active draft AND local report snapshot + photo vault in IndexedDB
    void Promise.all([
      saveActiveDraftToDb(nextReport),
      saveReportSnapshotToDb(nextReport),
    ])
      .then(() => {
        setLocalReports((prev) => {
          const filtered = prev.filter((r) => r.id !== nextReport.id);
          return [nextReport, ...filtered];
        });
        return loadAllStoredPhotosFromDb();
      })
      .then((allPhotos) => setLocalPhotos(allPhotos))
      .catch((err) => {
        if (isLocalStorageQuotaError(err)) {
          setStorageWarning(
            'Device storage is nearly full — consider clearing old local snapshots.'
          );
        }
      });

    // Automatically upload attached photos to organized Google Drive folders if Google Drive is connected & auto-upload is enabled
    const driveToken = getGoogleDriveAccessToken();
    if (driveToken && driveAutoUploadEnabled && shouldUploadNow) {
      void (async () => {
        setIsUploadingToDrive(true);
        let drivePhotoUploaded = 0;
        try {
          for (const photo of preparedPhotos) {
            await uploadPhotoProofToDrive({
              report: reportRef.current,
              itemNumber,
              photo,
              accessToken: driveToken,
              overwriteExisting: true,
            });
            drivePhotoUploaded++;
          }
          if (drivePhotoUploaded > 0) {
            setRecentDriveUploadNote(
              `Uploaded ${drivePhotoUploaded} photo(s) for Item #${itemNumber} to Google Drive`
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.toLowerCase().includes('expired') || msg.includes('401')) {
            clearGoogleDriveAccessToken();
          }
        } finally {
          setIsUploadingToDrive(false);
        }
      })();
    }

    if (shouldUploadNow) {
      showToast(
        `Auto-saving & syncing ${preparedPhotos.length} ${preparedPhotos.length === 1 ? 'photo' : 'photos'} (${hdUploadsEnabled ? 'HD' : 'Std'})…`
      );
      void (async () => {
        let succeeded = 0;
        let failed = 0;
        for (const photo of preparedPhotos) {
          const ok = await uploadSinglePhotoTask(
            activeUser,
            reportRef.current,
            itemNumber,
            photo
          );
          if (ok) succeeded++;
          else failed++;
        }
        if (failed === 0 && succeeded > 0) {
          showToast(
            `${succeeded} ${succeeded === 1 ? 'photo' : 'photos'} auto-saved & synced to cloud${driveToken && driveAutoUploadEnabled ? ' + Google Drive' : ''}`
          );
        } else if (failed > 0) {
          setHasUnsavedCloudChanges(true);
          if (typeof navigator === 'undefined' || navigator.onLine) {
            void backgroundSyncServiceRef.current?.triggerSync('scheduled');
            showToast(
              `${failed} ${failed === 1 ? 'photo' : 'photos'} saved locally — retrying cloud sync automatically`
            );
          } else {
            showToast(
              `${failed} ${failed === 1 ? 'photo' : 'photos'} saved locally — will auto-sync when online`
            );
          }
        }
      })();
    } else {
      setHasUnsavedCloudChanges(true);
      persistActiveSyncState({
        reportId: nextReport.id,
        hasUnsavedCloudChanges: true,
      });
      showToast(
        `Saved ${preparedPhotos.length} ${preparedPhotos.length === 1 ? 'photo' : 'photos'} locally — will auto-sync to cloud when online`
      );
    }
  };

  const retryPhotoUpload = (itemNumber: number, photoId: string) => {
    const current = reportRef.current.responses[itemNumber];
    const target = current?.photos.find((p) => p.id === photoId);
    if (!target) {
      console.warn('[PhotoUpload] Retry skipped — photo no longer in active report', {
        itemNumber,
        photoId,
      });
      setUploadDiagnostics((prev) => prev.filter((d) => d.photoId !== photoId));
      return;
    }

    console.info('[PhotoUpload] Manual retry requested', {
      itemNumber,
      photoId,
      previousState: target.uploadState,
      previousErrorCode: target.uploadErrorCode ?? null,
    });

    const cleanTarget: PhotoProof = {
      ...target,
      uploadState: 'uploading',
      uploadError: undefined,
      uploadErrorCode: undefined,
    };

    // Reset state synchronously on both ref and React state before starting task
    patchPhotoUploadFields(itemNumber, photoId, {
      uploadState: 'uploading',
      uploadError: undefined,
      uploadErrorCode: undefined,
    });

    void uploadSinglePhotoTask(
      user,
      reportRef.current,
      itemNumber,
      cleanTarget
    ).then((ok) => {
      if (ok) {
        showToast('Photo uploaded & saved online');
      } else {
        showToast('Retry failed — check diagnostic error code for details');
      }
    });
  };

  // Background sync service listening to navigator 'online' / 'offline', visibility events,
  // and periodic sweep checks to automatically sync any 'error' or 'local' photos
  // across BOTH the active draft AND saved local reports.
  useEffect(() => {
    const getPendingPhotos = (): BackgroundSyncPhotoItem[] => {
      const pending: BackgroundSyncPhotoItem[] = [];
      const seenKeys = new Set<string>();

      const activeRep = reportRef.current;
      if (activeCollaborationRef.current?.accessRole !== 'viewer') {
        for (const [numStr, resp] of Object.entries(activeRep.responses)) {
          const itemNumber = Number(numStr);
          for (const photo of resp.photos) {
            if (photo.uploadState === 'error' || photo.uploadState === 'local') {
              const key = `${activeRep.id}:${photo.id}`;
              if (!seenKeys.has(key)) {
                seenKeys.add(key);
                pending.push({ reportId: activeRep.id, itemNumber, photo });
              }
            }
          }
        }
      }

      // Also collect unsynced photos from saved local snapshots so no photo is left behind
      for (const localRep of localReportsRef.current) {
        if (localRep.id === activeRep.id) continue;
        const sharedSummary = sharedReportsRef.current.find(
          (r) => r.id === localRep.id
        );
        if (sharedSummary && sharedSummary.accessRole === 'viewer') continue;

        for (const [numStr, resp] of Object.entries(localRep.responses)) {
          const itemNumber = Number(numStr);
          for (const photo of resp.photos) {
            if (photo.uploadState === 'error' || photo.uploadState === 'local') {
              const key = `${localRep.id}:${photo.id}`;
              if (!seenKeys.has(key)) {
                seenKeys.add(key);
                pending.push({ reportId: localRep.id, itemNumber, photo });
              }
            }
          }
        }
      }

      return pending;
    };

    const service = new PhotoBackgroundSyncService({
      getPendingPhotos,
      canSync: () =>
        Boolean(effectiveUidRef.current) &&
        (typeof navigator === 'undefined' || navigator.onLine),
      uploadPhoto: async ({ reportId, itemNumber, photo }) => {
        const activeUser = userRef.current;
        const activeUid = activeUser?.uid || effectiveUidRef.current;
        if (!activeUid) return false;

        // Active draft photo -> reuse full upload task with live status badges
        if (reportId === reportRef.current.id) {
          const cleanPhoto: PhotoProof = {
            ...photo,
            uploadState: 'uploading',
            uploadError: undefined,
            uploadErrorCode: undefined,
          };
          return uploadSinglePhotoTask(
            activeUser,
            reportRef.current,
            itemNumber,
            cleanPhoto
          );
        }

        // Inactive saved local report photo -> upload directly & persist synced state back into IndexedDB
        const targetLocalReport = localReportsRef.current.find(
          (r) => r.id === reportId
        );
        if (!targetLocalReport) return false;

        const sharedMatch = sharedReportsRef.current.find(
          (r) => r.id === targetLocalReport.id
        );
        if (sharedMatch && sharedMatch.accessRole === 'viewer') return false;

        try {
          const result = await uploadSinglePhotoImmediatelyOnline(
            activeUid,
            targetLocalReport,
            itemNumber,
            photo,
            {
              reportOwnerId: sharedMatch?.ownerId || activeUid,
              actorName: resolveCurrentAccountActorName(
                activeAccountRef.current,
                activeUser
              ),
            }
          );

          const currResp = targetLocalReport.responses[itemNumber];
          if (currResp) {
            const updatedSnap: InspectionReport = {
              ...targetLocalReport,
              id: result.reportId,
              responses: {
                ...targetLocalReport.responses,
                [itemNumber]: {
                  ...currResp,
                  photos: currResp.photos.map((p) =>
                    p.id === photo.id || p.id === result.photoId
                      ? {
                          ...p,
                          id: result.photoId,
                          dataUrl: result.safeDataUrl,
                          uploadState: 'synced' as const,
                          uploadError: undefined,
                          uploadErrorCode: undefined,
                        }
                      : p
                  ),
                },
              },
            };
            await saveReportSnapshotToDb(updatedSnap).catch(() => undefined);
            setLocalReports((prev) =>
              prev.map((r) => (r.id === targetLocalReport.id ? updatedSnap : r))
            );
          }

          setCloudPhotos((prev) => {
            const filtered = prev.filter((p) => p.id !== result.storedRecord.id);
            return [result.storedRecord, ...filtered];
          });
          setLocalPhotos((prev) => {
            const exists = prev.some(
              (p) => p.id === photo.id || p.id === result.photoId
            );
            if (!exists) return [result.storedRecord, ...prev];
            return prev.map((p) =>
              p.id === photo.id || p.id === result.photoId
                ? { ...p, ...result.storedRecord }
                : p
            );
          });
          setLastSyncedAt(new Date().toISOString());
          return true;
        } catch (err) {
          console.warn('[BackgroundSync] Saved report photo sync failed:', {
            reportId,
            photoId: photo.id,
            err,
          });
          return false;
        }
      },
      onStateChange: (nextState) => {
        setBackgroundSyncState(nextState);
      },
      onSweepComplete: ({ trigger, succeeded, failed }) => {
        if (succeeded > 0 && failed === 0) {
          showToast(
            trigger === 'online'
              ? `Back online — auto-synced ${succeeded} ${succeeded === 1 ? 'photo' : 'photos'}`
              : `${succeeded} ${succeeded === 1 ? 'photo' : 'photos'} auto-synced to cloud`
          );
        } else if (failed > 0 && trigger !== 'scheduled') {
          showToast(
            `${failed} ${failed === 1 ? 'photo' : 'photos'} still failed — see diagnostics panel`
          );
        }
      },
    });

    backgroundSyncServiceRef.current = service;
    service.start();

    return () => {
      service.stop();
      backgroundSyncServiceRef.current = null;
    };
  }, []);

  // Automatically trigger background sync on startup / sign-in when offline-cached
  // 'error' or 'local' photos exist on the active report or any saved local reports.
  useEffect(() => {
    if (!isHydrated || !authReady) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    void backgroundSyncServiceRef.current?.triggerSync('signin');
  }, [isHydrated, authReady, effectiveUid]);

  const retryAllFailedPhotos = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('You are offline — background sync will run when back online');
      return;
    }
    void backgroundSyncServiceRef.current?.triggerSync('manual');
  };

  const updatePhotoCaption = (
    itemNumber: number,
    photoId: string,
    caption: string
  ) => {
    mutateReport(
      (prev) => {
        const current = prev.responses[itemNumber] ?? createEmptyResponse();
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          responses: {
            ...prev.responses,
            [itemNumber]: {
              ...current,
              photos: current.photos.map((p) =>
                p.id === photoId ? { ...p, caption } : p
              ),
            },
          },
        };
      },
      { photoId }
    );

    setLocalPhotos((prev) =>
      prev.map((p) => (p.id === photoId ? { ...p, caption } : p))
    );
    setCloudPhotos((prev) =>
      prev.map((p) => (p.id === photoId ? { ...p, caption } : p))
    );

    // If this photo is already synced online, debounce-sync its caption immediately
    const targetPhoto = reportRef.current.responses[itemNumber]?.photos.find(
      (p) => p.id === photoId
    );
    if (targetPhoto?.uploadState === 'synced') {
      const existingTimer = captionTimersRef.current.get(photoId);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timerId = window.setTimeout(() => {
        captionTimersRef.current.delete(photoId);
        void updatePhotoCaptionOnline(
          reportRef.current.id,
          photoId,
          caption
        )
          .then(() => {
            dirtyFieldsRef.current.photoIds.delete(photoId);
          })
          .catch(() => {
            // Keeps photoId in dirtyFieldsRef so autosave / reconnect flushes it cleanly
          });
      }, 650);
      captionTimersRef.current.set(photoId, timerId);
    }
  };

  const removePhotoFromItemAndStorage = async (
    itemNumber: number,
    photoId: string
  ) => {
    if (activeCollaborationRef.current?.accessRole === 'viewer') {
      showToast('View-only shared report — duplicate to modify photos');
      return;
    }

    const itemDef = ALL_CHECKLIST_ITEMS.find((it) => it.number === itemNumber);
    const targetPhoto = reportRef.current.responses[itemNumber]?.photos.find(
      (p) => p.id === photoId
    );

    requestPinConfirmation({
      title: 'Remove Photo from Checklist Item',
      description:
        'Enter your account security PIN (JN - _ _ _ _) to remove this photo from the checklist form. A separate protected copy will remain safely archived in your Photo Vault.',
      helperNote: `Item #${itemNumber}: ${itemDef?.text ?? ''}${
        targetPhoto?.fileName ? ` (${targetPhoto.fileName})` : ''
      }`,
      confirmButtonLabel: 'Remove from Checklist',
      onConfirm: async () => {
        const activeReportId = reportRef.current.id;
        uploadRunTokensRef.current.delete(photoId);
        setUploadDiagnostics((prev) =>
          prev.filter((d) => d.photoId !== photoId)
        );

        // Ensure the photo is explicitly saved in local Photo Vault before detaching from checklist form
        if (targetPhoto) {
          const section = CHECKLIST_SECTIONS.find((s) =>
            s.items.some((it) => it.number === itemNumber)
          );
          const vaultRecord: StoredPhotoRecord = {
            id: targetPhoto.id,
            reportId: activeReportId,
            storeLocation:
              reportRef.current.meta.storeLocation || 'Untitled Store',
            inspectionDate: reportRef.current.meta.dateOfInspection || '',
            itemNumber,
            sectionCode: section?.code ?? '',
            sectionTitle: section?.title ?? '',
            itemText: itemDef?.text ?? `Item #${itemNumber}`,
            complied: reportRef.current.responses[itemNumber]?.complied ?? '',
            deviation: reportRef.current.responses[itemNumber]?.deviation ?? '',
            caption: targetPhoto.caption,
            capturedAt: targetPhoto.capturedAt,
            fileName: targetPhoto.fileName,
            dataUrl: targetPhoto.dataUrl,
          };
          await upsertStoredPhotoInDb(vaultRecord).catch(() => undefined);
          setLocalPhotos((prev) => {
            const filtered = prev.filter((p) => p.id !== vaultRecord.id);
            return [vaultRecord, ...filtered];
          });
        }

        mutateReport(
          (prev) => {
            const current =
              prev.responses[itemNumber] ?? createEmptyResponse();
            return {
              ...prev,
              updatedAt: new Date().toISOString(),
              responses: {
                ...prev.responses,
                [itemNumber]: {
                  ...current,
                  photos: current.photos.filter((p) => p.id !== photoId),
                },
              },
            };
          },
          { itemNumber }
        );

        const localMatch = localReportsRef.current.find(
          (rep) => rep.id === activeReportId
        );
        if (localMatch) {
          const curr = localMatch.responses[itemNumber];
          if (curr && curr.photos.some((p) => p.id === photoId)) {
            const updatedSnap: InspectionReport = {
              ...localMatch,
              responses: {
                ...localMatch.responses,
                [itemNumber]: {
                  ...curr,
                  photos: curr.photos.filter((p) => p.id !== photoId),
                },
              },
            };
            await saveReportSnapshotToDb(updatedSnap).catch(() => undefined);
            setLocalReports((prev) =>
              prev.map((r) => (r.id === updatedSnap.id ? updatedSnap : r))
            );
          }
        }

        // Remove only from the checklist report online; keep it in /api/cloud/vault-photos and cloudPhotos
        if (
          cloudReports.some((r) => r.id === activeReportId) ||
          sharedReports.some((r) => r.id === activeReportId) ||
          cloudPhotos.some((p) => p.id === photoId)
        ) {
          try {
            await deleteSinglePhotoOnline(
              effectiveUid,
              activeReportId,
              photoId,
              { deleteFromVault: false }
            );
          } catch {
            // ignore if photo hadn't been synced yet
          }
        }

        showToast(
          'Removed from checklist item — separate copy remains safe in Photo Vault'
        );
      },
    });
  };

  const reattachStoredPhotoToChecklist = (record: StoredPhotoRecord) => {
    if (activeCollaborationRef.current?.accessRole === 'viewer') {
      showToast('View-only shared report — duplicate to attach photos');
      return;
    }

    const current =
      reportRef.current.responses[record.itemNumber] ?? createEmptyResponse();
    if (current.photos.some((p) => p.id === record.id)) {
      showToast(`Photo is already attached to Item #${record.itemNumber}`);
      return;
    }

    const restoredPhoto: PhotoProof = {
      id: record.id,
      dataUrl: record.dataUrl,
      caption: record.caption || '',
      capturedAt: record.capturedAt || new Date().toISOString(),
      fileName: record.fileName || `item-${record.itemNumber}-proof.jpg`,
      uploadState: 'local',
    };

    attachPhotosToItem(record.itemNumber, [restoredPhoto]);
    showToast(`Re-attached photo from Vault to Checklist Item #${record.itemNumber}`);
  };

  const deleteStoredPhotoRecord = async (record: StoredPhotoRecord) => {
    requestPinConfirmation({
      title: 'Permanently Delete Photo from Vault',
      description:
        'Enter your account security PIN (JN - _ _ _ _) to permanently delete this photo from the Photo Vault and any checklist item it is attached to.',
      helperNote: `Item #${record.itemNumber} (${record.storeLocation || 'Untitled Store'}) · ${record.fileName || record.id}`,
      confirmButtonLabel: 'Delete Permanently',
      onConfirm: async () => {
        uploadRunTokensRef.current.delete(record.id);
        const captionTimer = captionTimersRef.current.get(record.id);
        if (captionTimer) {
          window.clearTimeout(captionTimer);
          captionTimersRef.current.delete(record.id);
        }
        setUploadDiagnostics((prev) => {
          const next = prev.filter((d) => d.photoId !== record.id);
          if (next.length === 0) setDiagnosticsOverlayOpen(false);
          return next;
        });
        mutateReport(
          (prev) => {
            const current = prev.responses[record.itemNumber];
            if (!current || !current.photos.some((p) => p.id === record.id)) {
              return prev;
            }
            return {
              ...prev,
              updatedAt: new Date().toISOString(),
              responses: {
                ...prev.responses,
                [record.itemNumber]: {
                  ...current,
                  photos: current.photos.filter((p) => p.id !== record.id),
                },
              },
            };
          },
          { itemNumber: record.itemNumber }
        );
        try {
          await deleteStoredPhotoFromDb(record.id);
          setLocalPhotos((prev) => prev.filter((p) => p.id !== record.id));
        } catch {
          // ignore
        }
        const affectedSnapshot = localReportsRef.current.find(
          (rep) =>
            rep.id === record.reportId &&
            rep.responses[record.itemNumber]?.photos.some(
              (p) => p.id === record.id
            )
        );
        if (affectedSnapshot) {
          const curr = affectedSnapshot.responses[record.itemNumber];
          const updatedSnap: InspectionReport = {
            ...affectedSnapshot,
            responses: {
              ...affectedSnapshot.responses,
              [record.itemNumber]: {
                ...curr,
                photos: curr.photos.filter((p) => p.id !== record.id),
              },
            },
          };
          await saveReportSnapshotToDb(updatedSnap).catch(() => undefined);
          setLocalReports((prev) =>
            prev.map((r) => (r.id === updatedSnap.id ? updatedSnap : r))
          );
        }
        try {
          await deleteSinglePhotoOnline(
            effectiveUid,
            record.reportId,
            record.id,
            { deleteFromVault: true }
          );
          setCloudPhotos((prev) => prev.filter((p) => p.id !== record.id));
        } catch {
          // handled by cloudReports
        }
        showToast('Photo permanently deleted from Vault');
      },
    });
  };

  const bulkDeleteStoredPhotos = async (records: StoredPhotoRecord[]) => {
    if (records.length === 0) return;

    const editableRecords = records.filter((rec) => {
      if (
        rec.reportId === reportRef.current.id &&
        activeCollaborationRef.current?.accessRole === 'viewer'
      ) {
        return false;
      }
      const sharedSummary = sharedReports.find((r) => r.id === rec.reportId);
      if (sharedSummary && sharedSummary.accessRole === 'viewer') {
        return false;
      }
      return true;
    });

    if (editableRecords.length === 0) {
      showToast('Selected photos belong to view-only shared reports');
      return;
    }

    await new Promise<void>((resolve) => {
      requestPinConfirmation({
        title: `Permanently Delete ${editableRecords.length} ${
          editableRecords.length === 1 ? 'Photo' : 'Photos'
        } from Vault`,
        description:
          'Enter your account security PIN (JN - _ _ _ _) to permanently delete the selected photos from the Photo Vault, device storage, and cloud storage.',
        helperNote: `${editableRecords.length} selected photo ${
          editableRecords.length === 1 ? 'proof' : 'proofs'
        }`,
        confirmButtonLabel: `Delete ${editableRecords.length} ${
          editableRecords.length === 1 ? 'Photo' : 'Photos'
        }`,
        onConfirm: async () => {
          const deleteIdSet = new Set(editableRecords.map((r) => r.id));

          for (const id of deleteIdSet) {
            uploadRunTokensRef.current.delete(id);
            const timer = captionTimersRef.current.get(id);
            if (timer) {
              window.clearTimeout(timer);
              captionTimersRef.current.delete(id);
            }
          }

          setUploadDiagnostics((prev) => {
            const next = prev.filter((d) => !deleteIdSet.has(d.photoId));
            if (next.length === 0) setDiagnosticsOverlayOpen(false);
            return next;
          });

          const activeHasMatch = Object.values(
            reportRef.current.responses
          ).some((r) => r.photos.some((p) => deleteIdSet.has(p.id)));
          if (activeHasMatch) {
            mutateReport((prev) => {
              let changed = false;
              const nextResponses = { ...prev.responses };
              for (const [keyStr, resp] of Object.entries(prev.responses)) {
                const itemNum = Number(keyStr);
                const filtered = resp.photos.filter(
                  (p) => !deleteIdSet.has(p.id)
                );
                if (filtered.length !== resp.photos.length) {
                  changed = true;
                  nextResponses[itemNum] = { ...resp, photos: filtered };
                }
              }
              if (!changed) return prev;
              return {
                ...prev,
                updatedAt: new Date().toISOString(),
                responses: nextResponses,
              };
            });
          }

          await Promise.allSettled(
            editableRecords.map((rec) => deleteStoredPhotoFromDb(rec.id))
          );
          setLocalPhotos((prev) => prev.filter((p) => !deleteIdSet.has(p.id)));

          const affectedLocalSnapshots = localReportsRef.current.filter((rep) =>
            Object.values(rep.responses).some((r) =>
              r.photos.some((p) => deleteIdSet.has(p.id))
            )
          );
          if (affectedLocalSnapshots.length > 0) {
            const updatedSnapshots = affectedLocalSnapshots.map((rep) => {
              const nextResponses = { ...rep.responses };
              for (const [keyStr, resp] of Object.entries(rep.responses)) {
                const itemNum = Number(keyStr);
                const filtered = resp.photos.filter(
                  (p) => !deleteIdSet.has(p.id)
                );
                if (filtered.length !== resp.photos.length) {
                  nextResponses[itemNum] = { ...resp, photos: filtered };
                }
              }
              return { ...rep, responses: nextResponses };
            });
            await Promise.allSettled(
              updatedSnapshots.map((snap) => saveReportSnapshotToDb(snap))
            );
            const updatedById = new Map(updatedSnapshots.map((s) => [s.id, s]));
            setLocalReports((prev) =>
              prev.map((r) => updatedById.get(r.id) ?? r)
            );
          }

          const byReport = new Map<string, string[]>();
          for (const rec of editableRecords) {
            const list = byReport.get(rec.reportId) ?? [];
            list.push(rec.id);
            byReport.set(rec.reportId, list);
          }
          await Promise.allSettled(
            Array.from(byReport.entries()).map(([repId, ids]) =>
              deletePhotosBatchOnline(effectiveUid, repId, ids, {
                deleteFromVault: true,
              })
            )
          );
          setCloudPhotos((prev) => prev.filter((p) => !deleteIdSet.has(p.id)));

          const skippedCount = records.length - editableRecords.length;
          showToast(
            skippedCount > 0
              ? `Permanently deleted ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'} (${skippedCount} view-only skipped)`
              : `Permanently deleted ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'} from Vault`
          );
          resolve();
        },
      });
    });
  };

  const bulkRecaptionStoredPhotos = async (
    records: StoredPhotoRecord[],
    rawCaption: string
  ) => {
    if (records.length === 0) return;

    const editableRecords = records.filter((rec) => {
      if (
        rec.reportId === reportRef.current.id &&
        activeCollaborationRef.current?.accessRole === 'viewer'
      ) {
        return false;
      }
      const sharedSummary = sharedReports.find((r) => r.id === rec.reportId);
      if (sharedSummary && sharedSummary.accessRole === 'viewer') {
        return false;
      }
      return true;
    });

    if (editableRecords.length === 0) {
      showToast('Selected photos belong to view-only shared reports');
      return;
    }

    const nextCaption = rawCaption.trim().slice(0, 500);
    const targetIdSet = new Set(editableRecords.map((r) => r.id));

    for (const id of targetIdSet) {
      const timer = captionTimersRef.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        captionTimersRef.current.delete(id);
      }
    }

    // Update active report photos in one batch if matched
    const activeHasMatch = Object.values(reportRef.current.responses).some((r) =>
      r.photos.some((p) => targetIdSet.has(p.id))
    );
    if (activeHasMatch) {
      mutateReport((prev) => {
        let changed = false;
        const nextResponses = { ...prev.responses };
        for (const [keyStr, resp] of Object.entries(prev.responses)) {
          const itemNum = Number(keyStr);
          if (resp.photos.some((p) => targetIdSet.has(p.id))) {
            changed = true;
            nextResponses[itemNum] = {
              ...resp,
              photos: resp.photos.map((p) =>
                targetIdSet.has(p.id) ? { ...p, caption: nextCaption } : p
              ),
            };
          }
        }
        if (!changed) return prev;
        return {
          ...prev,
          updatedAt: new Date().toISOString(),
          responses: nextResponses,
        };
      });
    }

    // Update local IndexedDB photo records & local saved snapshots
    await Promise.allSettled(
      editableRecords.map((rec) =>
        upsertStoredPhotoInDb({ ...rec, caption: nextCaption })
      )
    );
    setLocalPhotos((prev) =>
      prev.map((p) =>
        targetIdSet.has(p.id) ? { ...p, caption: nextCaption } : p
      )
    );

    const affectedLocalSnapshots = localReports.filter((rep) =>
      Object.values(rep.responses).some((r) =>
        r.photos.some((p) => targetIdSet.has(p.id))
      )
    );
    if (affectedLocalSnapshots.length > 0) {
      const updatedSnapshots = affectedLocalSnapshots.map((rep) => {
        const nextResponses = { ...rep.responses };
        for (const [keyStr, resp] of Object.entries(rep.responses)) {
          const itemNum = Number(keyStr);
          if (resp.photos.some((p) => targetIdSet.has(p.id))) {
            nextResponses[itemNum] = {
              ...resp,
              photos: resp.photos.map((p) =>
                targetIdSet.has(p.id) ? { ...p, caption: nextCaption } : p
              ),
            };
          }
        }
        return { ...rep, responses: nextResponses };
      });
      await Promise.allSettled(
        updatedSnapshots.map((snap) => saveReportSnapshotToDb(snap))
      );
      const updatedById = new Map(updatedSnapshots.map((s) => [s.id, s]));
      setLocalReports((prev) => prev.map((r) => updatedById.get(r.id) ?? r));
    }

    // Update Firestore photo documents in one batch per report when online
    let cloudSyncFailed = 0;
    const cloudCandidates = editableRecords.filter(
      (rec) =>
        cloudPhotos.some((p) => p.id === rec.id) ||
        cloudReports.some((r) => r.id === rec.reportId) ||
        sharedReports.some((r) => r.id === rec.reportId)
    );
    if (cloudCandidates.length > 0) {
      const byReport = new Map<string, Array<{ photoId: string; caption: string }>>();
      for (const rec of cloudCandidates) {
        const list = byReport.get(rec.reportId) ?? [];
        list.push({ photoId: rec.id, caption: nextCaption });
        byReport.set(rec.reportId, list);
      }
      const results = await Promise.allSettled(
        Array.from(byReport.entries()).map(([repId, updates]) =>
          updatePhotosCaptionBatchOnline(repId, updates)
        )
      );
      for (let i = 0; i < results.length; i++) {
        if (results[i].status === 'rejected') {
          const entries = Array.from(byReport.values())[i] ?? [];
          cloudSyncFailed += entries.length;
        }
      }
      setCloudPhotos((prev) =>
        prev.map((p) =>
          targetIdSet.has(p.id) ? { ...p, caption: nextCaption } : p
        )
      );
    }

    const skippedCount = records.length - editableRecords.length;
    if (cloudSyncFailed > 0) {
      showToast(
        `Updated captions locally for ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'} (${cloudSyncFailed} pending cloud sync)`
      );
    } else if (skippedCount > 0) {
      showToast(
        `Updated captions for ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'} (${skippedCount} view-only skipped)`
      );
    } else {
      showToast(
        nextCaption
          ? `Updated caption for ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'}`
          : `Cleared caption for ${editableRecords.length} ${editableRecords.length === 1 ? 'photo' : 'photos'}`
      );
    }
  };

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const cred = await signInWithGoogle();
      setStorageWarning(null);
      setAuthError(null);
      showToast('Signed in with Google — online cloud storage enabled');
      if (cred.user) {
        userRef.current = cred.user;
        void backgroundSyncServiceRef.current?.triggerSync('signin');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('unauthorized-domain')) {
        const domainMsg = `Sign-in blocked on "${window.location.hostname}". Add this domain to Firebase Console → Authentication → Settings → Authorized domains.`;
        setStorageWarning(domainMsg);
        setAuthError(domainMsg);
      } else if (msg.includes('popup-blocked')) {
        const popupMsg =
          'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
        setAuthError(popupMsg);
        showToast(popupMsg);
      } else if (!msg.includes('popup-closed-by-user')) {
        const fallbackMsg =
          'Google sign-in could not be completed. Please allow popups and try again.';
        setAuthError(fallbackMsg);
        showToast(fallbackMsg);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    backgroundSyncServiceRef.current?.resetBackoff();
    clearCloudReportCache();
    setAuthError(null);
    await signOutUser();
    showToast('Signed out');
  };

  // Save current report (online to Firestore if signed in & online, plus local IndexedDB snapshot)
  const handleSaveCurrentReport = async () => {
    if (isReadOnlyViewer) {
      showToast('View-only shared report — click Duplicate to save your own copy');
      return;
    }
    if (cloudAutosaveTimerRef.current) {
      window.clearTimeout(cloudAutosaveTimerRef.current);
      cloudAutosaveTimerRef.current = null;
    }
    if (autosaveRetryTimerRef.current) {
      window.clearTimeout(autosaveRetryTimerRef.current);
      autosaveRetryTimerRef.current = null;
    }
    // Clear any pending debounced caption timers since full save writes all captions
    for (const timerId of captionTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    captionTimersRef.current.clear();

    setIsSavingOnline(true);
    setStorageWarning(null);
    const isOnlineNow =
      typeof navigator === 'undefined' ? true : navigator.onLine;

    try {
      const baseReport = withResolvedSequence({
        ...reportRef.current,
        updatedAt: new Date().toISOString(),
      });

      // When offline, normalize any in-flight 'uploading' photos to 'local' so background sync picks them up cleanly
      const snapshot: InspectionReport = isOnlineNow
        ? baseReport
        : {
            ...baseReport,
            responses: Object.fromEntries(
              Object.entries(baseReport.responses).map(([k, resp]) => [
                Number(k),
                {
                  ...resp,
                  photos: resp.photos.map((ph) =>
                    ph.uploadState === 'uploading'
                      ? {
                          ...ph,
                          uploadState: 'local' as const,
                          uploadError: undefined,
                          uploadErrorCode: undefined,
                        }
                      : ph
                  ),
                },
              ])
            ),
          };

      try {
        await saveReportSnapshotToDb(snapshot);
        await saveActiveDraftToDb(snapshot);
        setLocalReports((prev) => {
          const filtered = prev.filter((r) => r.id !== snapshot.id);
          return [snapshot, ...filtered];
        });
        const refreshedLocal = await loadAllStoredPhotosFromDb();
        setLocalPhotos(refreshedLocal);
      } catch (localErr) {
        if (isLocalStorageQuotaError(localErr)) {
          setStorageWarning(
            'Device storage is full — saving online, consider clearing old local snapshots.'
          );
        }
      }

      if (!isOnlineNow) {
        setReport(snapshot);
        setHasUnsavedCloudChanges(true);
        persistActiveSyncState({
          reportId: snapshot.id,
          hasUnsavedCloudChanges: true,
        });
        showToast(
          'Saved locally offline — report & photos will auto-sync when online'
        );
        return;
      }

      const collab = activeCollaborationRef.current;
      const actorName = resolveCurrentAccountActorName(activeAccount, user);
      const nextSyncVersion = (collab?.syncVersion ?? 0) + 1;
      const {
        report: savedOnline,
        syncVersion,
        failedPhotoCount,
      } = await saveReportOnline(effectiveUid, snapshot, {
        actorName,
        reportOwnerId: collab?.ownerId || effectiveUid,
        nextSyncVersion,
      });

      // Persist updated 'synced' photo states & normalized signatures back into IndexedDB
      const idbOps: Array<Promise<unknown>> = [
        saveReportSnapshotToDb(savedOnline),
        saveActiveDraftToDb(savedOnline),
      ];
      if (savedOnline.id !== snapshot.id) {
        idbOps.push(deleteSavedReportFromDb(snapshot.id));
      }
      await Promise.allSettled(idbOps);
      const refreshedLocalPhotos = await loadAllStoredPhotosFromDb();
      setLocalPhotos(refreshedLocalPhotos);
      setLocalReports((prev) => {
        const filtered = prev.filter(
          (r) => r.id !== savedOnline.id && r.id !== snapshot.id
        );
        return [savedOnline, ...filtered];
      });

      const syncedIso = new Date().toISOString();
      setReport(savedOnline);
      setLastCloudSaveError(null);
      setHasUnsavedCloudChanges(failedPhotoCount > 0);
      setRemoteUpdateNotice(null);
      resetDirtyTracker();
      setLastSyncedAt(syncedIso);
      persistActiveSyncState({
        reportId: savedOnline.id,
        hasUnsavedCloudChanges: failedPhotoCount > 0,
        lastSyncedAt: syncedIso,
      });
      setActiveCollaboration((prev) =>
        prev
          ? {
              ...prev,
              syncVersion,
              lastEditedByUid: effectiveUid,
              lastEditedByName: actorName,
            }
          : prev
      );
      // Clear diagnostic entries for any photos that successfully synced during full save
      const syncedPhotoIds = new Set<string>();
      for (const resp of Object.values(savedOnline.responses)) {
        for (const ph of resp.photos) {
          if (ph.uploadState === 'synced') {
            syncedPhotoIds.add(ph.id);
          }
        }
      }
      if (syncedPhotoIds.size > 0) {
        setUploadDiagnostics((prev) => {
          const next = prev.filter((d) => !syncedPhotoIds.has(d.photoId));
          if (next.length === 0) setDiagnosticsOverlayOpen(false);
          return next;
        });
      }

      // Immediately merge saved photos into cloudPhotos in memory (never pruning existing vault photos)
      const savedPhotoRecords = extractPhotoRecordsFromReport(savedOnline).filter(
        (rec) => syncedPhotoIds.has(rec.id)
      );
      fetchedPhotoCountsRef.current.set(savedOnline.id, savedPhotoRecords.length);
      setCloudPhotos((prev) => {
        const byId = new Map<string, StoredPhotoRecord>();
        for (const p of prev) byId.set(p.id, p);
        for (const p of savedPhotoRecords) byId.set(p.id, p);
        return Array.from(byId.values()).sort((a, b) =>
          (b.capturedAt || '').localeCompare(a.capturedAt || '')
        );
      });

      // Record a version history entry for this manual save
      void recordChecklistHistorySnapshot(savedOnline, 'manual_save', {
        force: true,
      });

      // Also sweep any queued photos remaining on other saved local reports
      if (otherReportsPendingPhotoCount > 0 || failedPhotoCount > 0) {
        void backgroundSyncServiceRef.current?.triggerSync('scheduled');
      }

      if (failedPhotoCount > 0) {
        showToast(
          `Report saved online, ${failedPhotoCount} ${
            failedPhotoCount === 1 ? 'photo' : 'photos'
          } retrying automatically`
        );
      } else {
        showToast('Report and all photo proofs saved online');
      }
    } catch (err) {
      const details = extractFirebaseErrorDetails(err);
      console.error('[SaveOnline] Failed to save report online:', {
        code: details.code,
        summary: details.friendlySummary,
        path: details.path,
        rawMessage: details.rawMessage,
      });
      setLastCloudSaveError({
        code: details.code,
        summary: details.friendlySummary,
        detail: details.rawMessage,
        at: new Date().toISOString(),
      });
      if (
        details.code === 'resource-exhausted' ||
        details.code === 'storage/quota-exceeded' ||
        details.rawMessage.includes('Quota exceeded')
      ) {
        setStorageWarning(
          'Daily Firestore free tier quota exceeded. Quota resets tomorrow; your work remains saved locally.'
        );
      } else {
        showToast(
          `Saved locally — cloud sync failed (${details.friendlySummary})`
        );
      }
    } finally {
      setIsSavingOnline(false);
    }
  };

  const handleShareCurrentReport = async () => {
    if (!user) {
      showToast('Sign in with Google to share reports online');
      return;
    }
    if (activeCollaboration && activeCollaboration.accessRole !== 'owner') {
      showToast('Only the report owner can manage sharing permissions');
      return;
    }
    // Ensure report exists online before opening Share dialog
    const existing = cloudReports.find((r) => r.id === report.id);
    if (!existing) {
      setIsSavingOnline(true);
      try {
        const actorName = resolveCurrentAccountActorName(activeAccount, user);
        const { report: savedOnline } = await saveReportOnline(user.uid, report, {
          actorName,
          reportOwnerId: user.uid,
          nextSyncVersion: 1,
        });
        setReport(savedOnline);
        setHasUnsavedCloudChanges(false);
        setLastSyncedAt(new Date().toISOString());
        resetDirtyTracker();
        setShareModalReportId(savedOnline.id);
      } catch {
        showToast('Save the report online before sharing');
      } finally {
        setIsSavingOnline(false);
      }
      return;
    }
    setShareModalReportId(existing.id);
  };

  const handleDuplicateCloudReport = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      const actorName = resolveCurrentAccountActorName(activeAccount, user);
      const nextReportSequence = computeNextBranchReportSequence(
        loaded.report.meta.storeLocation,
        loaded.report.meta.dateOfInspection,
        allKnownReportRecords
      );
      const duplicated = await duplicateReportOnline(
        effectiveUid,
        actorName,
        loaded.report,
        { nextReportSequence }
      );
      setCustomBranchForReportId(null);
      lastHistorySnapshotRef.current.set(
        sanitizeId(duplicated.id, 'insp'),
        duplicated
      );
      setReport(duplicated);
      setActiveCollaboration(null);
      setHasUnsavedCloudChanges(false);
      setLastSyncedAt(duplicated.updatedAt || new Date().toISOString());
      setRemoteUpdateNotice(null);
      resetDirtyTracker();
      setViewMode('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast('Duplicated into your online reports');
    } catch {
      showToast('Could not duplicate report');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDuplicateCurrentReport = async () => {
    setIsSavingOnline(true);
    try {
      const actorName = resolveCurrentAccountActorName(activeAccount, user);
      const nextReportSequence = computeNextBranchReportSequence(
        report.meta.storeLocation,
        report.meta.dateOfInspection,
        allKnownReportRecords
      );
      const duplicated = await duplicateReportOnline(
        effectiveUid,
        actorName,
        report,
        {
          nextReportSequence,
        }
      );
      setCustomBranchForReportId(null);
      setReport(duplicated);
      setActiveCollaboration(null);
      setHasUnsavedCloudChanges(false);
      setLastSyncedAt(duplicated.updatedAt || new Date().toISOString());
      setRemoteUpdateNotice(null);
      resetDirtyTracker();
      setViewMode('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast('Created an editable copy in your online reports');
    } catch {
      showToast('Could not duplicate report');
    } finally {
      setIsSavingOnline(false);
    }
  };

  const handleLeaveSharedReport = async (reportId: string) => {
    if (!user?.email) return;
    setBusyReportId(reportId);
    try {
      await leaveSharedReportOnline(user.email, reportId);
      if (report.id === reportId) {
        setReport(createBlankInspectionForAccount());
        setActiveCollaboration(null);
        setHasUnsavedCloudChanges(false);
        setLastSyncedAt(null);
        setRemoteUpdateNotice(null);
        resetDirtyTracker();
      }
      showToast('Removed from Shared With Me');
    } catch {
      showToast('Could not leave shared report');
    } finally {
      setBusyReportId(null);
    }
  };

  const handlePullLatestRemoteReport = async () => {
    setBusyReportId(report.id);
    try {
      const fresh = await loadReportWithPhotosOnline(
        effectiveUid,
        report.id,
        user?.email
      );
      if (fresh) {
        setReport(fresh.report);
        setActiveCollaboration(fresh.collaboration);
        setHasUnsavedCloudChanges(false);
        setLastSyncedAt(fresh.report.updatedAt || new Date().toISOString());
        setRemoteUpdateNotice(null);
        resetDirtyTracker();
        showToast('Pulled latest version from cloud');
      }
    } catch {
      showToast('Could not refresh latest version');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleUploadLocalReportToCloud = async (entry: InspectionReport) => {
    setBusyReportId(entry.id);
    try {
      const actorName = resolveCurrentAccountActorName(activeAccount, user);
      const { report: savedOnline, failedPhotoCount } = await saveReportOnline(
        effectiveUid,
        withResolvedSequence(entry),
        {
          actorName,
          reportOwnerId: effectiveUid,
          nextSyncVersion: 1,
        }
      );
      await saveReportSnapshotToDb(savedOnline).catch(() => undefined);
      setLocalReports((prev) => {
        const filtered = prev.filter((r) => r.id !== savedOnline.id);
        return [savedOnline, ...filtered];
      });
      if (reportRef.current.id === savedOnline.id) {
        const syncedIso = new Date().toISOString();
        setReport(savedOnline);
        setHasUnsavedCloudChanges(failedPhotoCount > 0);
        setLastSyncedAt(syncedIso);
        resetDirtyTracker();
        persistActiveSyncState({
          reportId: savedOnline.id,
          hasUnsavedCloudChanges: failedPhotoCount > 0,
          lastSyncedAt: syncedIso,
        });
      }
      showToast(
        failedPhotoCount > 0
          ? `Report synced online (${failedPhotoCount} ${
              failedPhotoCount === 1 ? 'photo' : 'photos'
            } failed)`
          : 'Local report and photos synced online'
      );
    } catch {
      showToast('Could not sync report online');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleEditCloudReport = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      const resolvedReport = withResolvedSequence(loaded.report);
      lastHistorySnapshotRef.current.set(
        sanitizeId(resolvedReport.id, 'insp'),
        resolvedReport
      );
      setCustomBranchForReportId(null);
      setReport(resolvedReport);
      setActiveCollaboration(loaded.collaboration);
      setHasUnsavedCloudChanges(false);
      setLastSyncedAt(loaded.report.updatedAt || new Date().toISOString());
      setRemoteUpdateNotice(null);
      resetDirtyTracker();
      setActiveSectionCode('ALL');
      setFilterMode('all');
      setSearchQuery('');
      setViewMode('form');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast(
        loaded.collaboration.accessRole === 'viewer'
          ? 'Opened shared report (View Only)'
          : 'Loaded online report for editing'
      );
    } catch {
      showToast('Could not load report');
    } finally {
      setBusyReportId(null);
    }
  };

  const handlePreviewCloudReport = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      setCustomBranchForReportId(null);
      setReport(withResolvedSequence(loaded.report));
      setActiveCollaboration(loaded.collaboration);
      setHasUnsavedCloudChanges(false);
      setLastSyncedAt(loaded.report.updatedAt || new Date().toISOString());
      setRemoteUpdateNotice(null);
      resetDirtyTracker();
      setViewMode('report');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      showToast('Could not load report preview');
    } finally {
      setBusyReportId(null);
    }
  };

  const autoUploadDownloadedReportToDrive = useCallback(
    (
      targetReport: InspectionReport,
      blob: Blob,
      fileName: string,
      mimeType: string,
      formatLabel: string
    ) => {
      const driveToken = getGoogleDriveAccessToken();
      if (!driveToken || !driveAutoUploadEnabled) return;
      void (async () => {
        setIsUploadingToDrive(true);
        try {
          const { folders } = await uploadDownloadedReportToDrive({
            report: targetReport,
            blob,
            fileName,
            mimeType,
            accessToken: driveToken,
            overwriteExisting: true,
          });
          // Also ensure any attached photos on this report are organized in Google Drive
          const photosToSync = collectIndexedPhotos(targetReport);
          for (const entry of photosToSync) {
            await uploadPhotoProofToDrive({
              report: targetReport,
              itemNumber: entry.itemNumber,
              photo: entry.photo,
              photoIndex: entry.photoIndex,
              accessToken: driveToken,
              overwriteExisting: true,
            });
          }
          setRecentDriveUploadNote(
            `Saved ${fileName} (+${photosToSync.length} photos) to Drive/${folders.branchName}/${folders.reportFolderName}`
          );
          showToast(
            `${formatLabel} downloaded & organized in Google Drive (${folders.branchName} / ${folders.reportFolderName})`
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.toLowerCase().includes('expired') || msg.includes('401')) {
            clearGoogleDriveAccessToken();
          }
        } finally {
          setIsUploadingToDrive(false);
        }
      })();
    },
    [driveAutoUploadEnabled]
  );

  const handleDownloadCloudReportPdf = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      const resolved = withResolvedSequence(loaded.report);
      const { blob, fileName } = await exportInspectionToPdf(
        resolved,
        exportOptions
      );
      showToast('PDF report downloaded');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/pdf',
        'PDF report'
      );
    } catch {
      showToast('Could not download report PDF');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDownloadCloudReportExcel = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      const resolved = withResolvedSequence(loaded.report);
      const { blob, fileName } = await exportInspectionToExcel(resolved);
      showToast('Excel (.xlsx) report downloaded');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Excel (.xlsx) report'
      );
    } catch {
      showToast('Could not download Excel report');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDownloadCloudReportDocx = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      const resolved = withResolvedSequence(loaded.report);
      const { blob, fileName } = await exportInspectionToDocx(
        resolved,
        exportOptions
      );
      showToast('Word (.docx) report downloaded');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Word (.docx) report'
      );
    } catch {
      showToast('Could not download Word (.docx) report');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleEmailCloudReport = async (reportId: string) => {
    setBusyReportId(reportId);
    try {
      const loaded = await loadReportWithPhotosOnline(
        effectiveUid,
        reportId,
        user?.email
      );
      if (!loaded) {
        showToast('Report not found');
        return;
      }
      setEmailReportTarget(withResolvedSequence(loaded.report));
    } catch {
      showToast('Could not load report for emailing');
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDeleteCloudReport = async (reportId: string) => {
    const targetSummary = cloudReports.find((r) => r.id === reportId);
    const label = targetSummary
      ? `${targetSummary.storeLocation || 'Untitled Store'} (${targetSummary.dateOfInspection || 'No date'})`
      : `Report ID: ${reportId}`;

    requestPinConfirmation({
      title: 'Delete Online Checklist Report',
      description:
        'Enter your account security PIN (JN - _ _ _ _) to delete this checklist report. All photos uploaded with this checklist will remain safely archived in your separate Photo Vault.',
      helperNote: label,
      confirmButtonLabel: 'Delete Checklist Report',
      onConfirm: async () => {
        setBusyReportId(reportId);
        try {
          await deleteReportOnline(effectiveUid, reportId);
          await deleteSavedReportFromDb(reportId);
          fetchedPhotoCountsRef.current.delete(reportId);
          setLocalReports((prev) => prev.filter((r) => r.id !== reportId));
          if (reportRef.current.id === reportId) {
            setReport(createBlankInspectionForAccount());
            setActiveCollaboration(null);
            setHasUnsavedCloudChanges(false);
            setLastSyncedAt(null);
            setRemoteUpdateNotice(null);
            resetDirtyTracker();
          }
          showToast(
            'Checklist report deleted — photos remain safely stored in Photo Vault'
          );
        } catch {
          showToast('Could not delete online report');
        } finally {
          setBusyReportId(null);
        }
      },
    });
  };

  const handleDeleteLocalReport = async (id: string) => {
    const targetLocal = localReportsRef.current.find((r) => r.id === id);
    const label = targetLocal
      ? `${targetLocal.meta.storeLocation || 'Untitled Store'} (${targetLocal.meta.dateOfInspection || 'No date'})`
      : `Local Snapshot ID: ${id}`;

    requestPinConfirmation({
      title: 'Delete Local Checklist Snapshot',
      description:
        'Enter your account security PIN (JN - _ _ _ _) to remove this local checklist snapshot. Photos remain safely stored in your Photo Vault.',
      helperNote: label,
      confirmButtonLabel: 'Delete Local Snapshot',
      onConfirm: async () => {
        try {
          await deleteSavedReportFromDb(id);
          setLocalReports((prev) => prev.filter((r) => r.id !== id));
          if (
            reportRef.current.id === id &&
            !cloudReports.some((r) => r.id === id) &&
            !sharedReports.some((r) => r.id === id)
          ) {
            setCustomBranchForReportId(null);
            setReport(createBlankInspectionForAccount());
            setActiveCollaboration(null);
            setHasUnsavedCloudChanges(false);
            setLastSyncedAt(null);
            setRemoteUpdateNotice(null);
            resetDirtyTracker();
          }
          showToast(
            'Local checklist snapshot removed — photos remain safe in Photo Vault'
          );
        } catch {
          showToast('Could not delete snapshot');
        }
      },
    });
  };

  const handleDiscardCurrentDraft = () => {
    requestPinConfirmation({
      title: 'Discard Current Checklist Draft',
      description:
        'Enter your account security PIN (JN - _ _ _ _) to discard the current unsaved checklist draft. Any photos already captured remain safe in your Photo Vault.',
      helperNote: `${report.meta.storeLocation || 'Untitled Store Inspection'} (${report.meta.dateOfInspection || 'Draft'})`,
      confirmButtonLabel: 'Discard Draft',
      onConfirm: () => {
        setCustomBranchForReportId(null);
        setReport(createBlankInspectionForAccount());
        setActiveCollaboration(null);
        setHasUnsavedCloudChanges(false);
        setLastSyncedAt(null);
        setRemoteUpdateNotice(null);
        resetDirtyTracker();
        showToast('Unsaved checklist draft discarded');
      },
    });
  };

  const handleOpenChecklistHistory = useCallback(
    async (
      targetReportId?: string,
      source?: 'current' | 'cloud' | 'shared' | 'local'
    ) => {
      const idToOpen = targetReportId || reportRef.current.id;
      let activeRep = reportRef.current;
      if (
        idToOpen !== reportRef.current.id &&
        source &&
        source !== 'current'
      ) {
        if (source === 'local') {
          const match = localReportsRef.current.find((r) => r.id === idToOpen);
          if (match) {
            activeRep = withResolvedSequence(match);
            reportRef.current = activeRep;
            setReport(activeRep);
          }
        } else {
          const loaded = await loadReportWithPhotosOnline(
            effectiveUid,
            idToOpen,
            user?.email
          ).catch(() => null);
          if (loaded) {
            activeRep = withResolvedSequence(loaded.report);
            reportRef.current = activeRep;
            setReport(activeRep);
            setActiveCollaboration(loaded.collaboration);
          }
        }
      }
      setHistoryModalOpen(true);
      await refreshReportHistoryEntries(
        idToOpen,
        combinedStoredPhotos,
        activeRep.signOffs
      );
    },
    [
      combinedStoredPhotos,
      effectiveUid,
      refreshReportHistoryEntries,
      user?.email,
      withResolvedSequence,
    ]
  );

  const handleCreateManualHistoryCheckpoint = useCallback(
    async (label?: string) => {
      await recordChecklistHistorySnapshot(
        reportRef.current,
        'checkpoint',
        {
          actionLabel: label ? `Checkpoint: ${label}` : 'Manual Checkpoint',
          changeSummary: label
            ? `Checkpoint: ${label}`
            : 'Manual checkpoint saved',
          force: true,
        }
      );
      showToast('Saved version checkpoint to checklist history');
    },
    [recordChecklistHistorySnapshot]
  );

  const handleRestoreHistoryEntry = useCallback(
    async (entry: ChecklistHistoryEntry) => {
      if (isReadOnlyViewer) {
        showToast('View-only shared report — duplicate to restore a version');
        return;
      }

      // First record a safety backup snapshot of the current form before restoring
      await recordChecklistHistorySnapshot(
        reportRef.current,
        'checkpoint',
        {
          actionLabel: 'Pre-Restore Backup',
          changeSummary: `Auto-backup before restoring v${entry.syncVersion}`,
          force: true,
        }
      );

      // Merge any photos from combinedStoredPhotos so restored snapshot has full photo dataUrls
      const photoById = new Map<string, StoredPhotoRecord>();
      for (const p of localPhotos) photoById.set(p.id, p);
      for (const p of cloudPhotos) photoById.set(p.id, p);

      const restoredResponses: Record<number, ItemResponse> = {};
      for (const item of ALL_CHECKLIST_ITEMS) {
        const snapResp =
          entry.snapshot.responses[item.number] ?? createEmptyResponse();
        restoredResponses[item.number] = {
          ...snapResp,
          photos: (snapResp.photos ?? []).map((ph) => {
            if (ph.dataUrl) return ph;
            const vaultMatch = photoById.get(ph.id);
            return vaultMatch ? { ...ph, dataUrl: vaultMatch.dataUrl } : ph;
          }),
        };
      }

      const restoredReport: InspectionReport = withResolvedSequence({
        ...entry.snapshot,
        id: reportRef.current.id,
        updatedAt: new Date().toISOString(),
        responses: restoredResponses,
      });

      reportRef.current = restoredReport;
      setReport(restoredReport);
      dirtyFieldsRef.current.full = true;
      editVersionRef.current += 1;
      setHasUnsavedCloudChanges(true);

      await recordChecklistHistorySnapshot(restoredReport, 'restore', {
        actionLabel: `Restored v${entry.syncVersion}`,
        changeSummary: `Restored checklist to Version v${entry.syncVersion} (${new Date(entry.savedAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`,
        force: true,
      });

      setHistoryModalOpen(false);
      setViewMode('form');
      showToast(`Restored checklist to Version v${entry.syncVersion}`);
    },
    [
      cloudPhotos,
      isReadOnlyViewer,
      localPhotos,
      recordChecklistHistorySnapshot,
      withResolvedSequence,
    ]
  );

  const handleExportMergedPdf = async (items: MergedReportSelectionItem[]) => {
    if (items.length === 0 || isExportingMergedPdf) return;
    setIsExportingMergedPdf(true);
    setMergedPdfProgress({ current: 0, total: items.length });
    try {
      const resolvedReports: InspectionReport[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setMergedPdfProgress({ current: i + 1, total: items.length });

        if (
          item.id === report.id &&
          hasUnsavedCloudChanges &&
          activeCollaboration?.accessRole !== 'viewer'
        ) {
          resolvedReports.push(withResolvedSequence(report));
          continue;
        }

        if (item.source === 'local') {
          const localEntry = localReports.find((r) => r.id === item.id);
          if (localEntry) {
            resolvedReports.push(withResolvedSequence(localEntry));
          }
          continue;
        }

        const loaded = await loadReportWithPhotosOnline(
          effectiveUid,
          item.id,
          user?.email
        );
        if (loaded) {
          resolvedReports.push(withResolvedSequence(loaded.report));
          continue;
        }

        const fallbackLocal = localReports.find((r) => r.id === item.id);
        if (fallbackLocal) {
          resolvedReports.push(withResolvedSequence(fallbackLocal));
        }
      }

      if (resolvedReports.length === 0) {
        showToast('No selected reports could be loaded for export');
        return;
      }

      const result = await exportMergedReportsToPdf(
        resolvedReports,
        exportOptions,
        (current, total) => setMergedPdfProgress({ current, total })
      );
      showToast(
        `Exported merged PDF (${result.reportCount} ${
          result.reportCount === 1 ? 'report' : 'reports'
        }, ${result.pageCount} pages)`
      );

      const driveToken = getGoogleDriveAccessToken();
      if (
        driveToken &&
        driveAutoUploadEnabled &&
        result.blob &&
        result.fileName
      ) {
        if (resolvedReports.length === 1) {
          autoUploadDownloadedReportToDrive(
            resolvedReports[0],
            result.blob,
            result.fileName,
            'application/pdf',
            'PDF report'
          );
        } else {
          void (async () => {
            setIsUploadingToDrive(true);
            try {
              await uploadMergedReportToDrive({
                blob: result.blob!,
                fileName: result.fileName!,
                reportCount: result.reportCount,
                accessToken: driveToken,
              });
              setRecentDriveUploadNote(
                `Uploaded ${result.fileName} to Drive / Consolidated & Merged Reports`
              );
              showToast(
                'Merged PDF also uploaded to Google Drive (Consolidated & Merged Reports)'
              );
            } catch {
              // ignore background upload errors
            } finally {
              setIsUploadingToDrive(false);
            }
          })();
        }
      }
    } catch {
      showToast('Could not export merged PDF');
    } finally {
      setIsExportingMergedPdf(false);
      setMergedPdfProgress(null);
    }
  };

  const handleResolveReportForComparison = useCallback(
    async (
      id: string,
      source: 'current' | 'cloud' | 'shared' | 'local'
    ): Promise<InspectionReport | null> => {
      if (
        source === 'current' ||
        (id === report.id &&
          hasUnsavedCloudChanges &&
          activeCollaboration?.accessRole !== 'viewer')
      ) {
        return withResolvedSequence(report);
      }

      if (source === 'local') {
        const localEntry = localReports.find((r) => r.id === id);
        if (localEntry) {
          return withResolvedSequence(localEntry);
        }
      }

      try {
        const loaded = await loadReportWithPhotosOnline(
          effectiveUid,
          id,
          user?.email
        );
        if (loaded) {
          return withResolvedSequence(loaded.report);
        }
      } catch {
        // Fallback to local or current report below
      }

      const fallbackLocal = localReports.find((r) => r.id === id);
      if (fallbackLocal) {
        return withResolvedSequence(fallbackLocal);
      }

      if (id === report.id) {
        return withResolvedSequence(report);
      }

      return null;
    },
    [
      report,
      hasUnsavedCloudChanges,
      activeCollaboration?.accessRole,
      withResolvedSequence,
      localReports,
      effectiveUid,
      user?.email,
    ]
  );

  const markSectionAllYes = (sectionCode: string) => {
    const section = CHECKLIST_SECTIONS.find((s) => s.code === sectionCode);
    if (!section) return;
    mutateReport((prev) => {
      const nextResponses = { ...prev.responses };
      for (const item of section.items) {
        const current = nextResponses[item.number] ?? createEmptyResponse();
        if (!current.complied) {
          nextResponses[item.number] = { ...current, complied: 'Yes' };
        }
      }
      const allAlreadyAnswered = section.items.every((it) =>
        Boolean(prev.responses[it.number]?.complied)
      );
      if (allAlreadyAnswered) {
        for (const item of section.items) {
          const current = nextResponses[item.number] ?? createEmptyResponse();
          nextResponses[item.number] = { ...current, complied: 'Yes' };
        }
      }
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        responses: nextResponses,
      };
    });
    showToast(`Section ${sectionCode} marked Yes`);
  };

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      const resolved = withResolvedSequence(report);
      const { blob, fileName } = await exportInspectionToPdf(
        resolved,
        exportOptions
      );
      showToast('PDF exported successfully');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/pdf',
        'PDF report'
      );
    } catch {
      showToast('Could not generate PDF. Please try again.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportExcel = async () => {
    setIsExportingExcel(true);
    try {
      const resolved = withResolvedSequence(report);
      const { blob, fileName } = await exportInspectionToExcel(resolved);
      showToast('Excel (.xlsx) report exported');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Excel (.xlsx) report'
      );
    } catch {
      showToast('Could not generate Excel file. Please try again.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleExportDocx = async () => {
    setIsExportingDocx(true);
    try {
      const resolved = withResolvedSequence(report);
      const { blob, fileName } = await exportInspectionToDocx(
        resolved,
        exportOptions
      );
      showToast('Word (.docx) report saved');
      autoUploadDownloadedReportToDrive(
        resolved,
        blob,
        fileName,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Word (.docx) report'
      );
    } catch {
      showToast('Could not generate Word (.docx) file. Please try again.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleDownloadBlankPdf = async () => {
    try {
      await exportBlankChecklistPdf();
      showToast('Blank checklist PDF (sheet only) downloaded');
    } catch {
      showToast('Could not generate blank checklist PDF.');
    }
  };

  const handleDownloadBlankExcel = async () => {
    try {
      await exportBlankChecklistExcel();
      showToast('Blank checklist Excel (.xlsx) downloaded');
    } catch {
      showToast('Could not generate blank checklist Excel file.');
    }
  };

  const handleDownloadBlankDocx = async () => {
    try {
      await exportBlankChecklistDocx();
      showToast('Blank checklist Word (.docx) downloaded');
    } catch {
      showToast('Could not generate blank checklist Word (.docx) file.');
    }
  };

  const handleCreateBlankForBranch = (branchName?: string) => {
    autoHydratedLatestCloudReportRef.current = true;
    const fresh = createBlankInspectionForAccount();
    const cleanedBranch = branchName?.trim() || '';
    if (cleanedBranch) {
      fresh.meta.storeLocation = cleanedBranch;
      fresh.meta.reportSequence = computeNextBranchReportSequence(
        cleanedBranch,
        fresh.meta.dateOfInspection,
        allKnownReportRecords,
        fresh.id
      );
      setCustomBranchForReportId(isPresetBranch(cleanedBranch) ? null : fresh.id);
    } else {
      setCustomBranchForReportId(null);
    }
    lastHistorySnapshotRef.current.set(sanitizeId(fresh.id, 'insp'), fresh);
    setReport(fresh);
    setActiveCollaboration(null);
    setHasUnsavedCloudChanges(Boolean(cleanedBranch));
    setLastSyncedAt(null);
    setRemoteUpdateNotice(null);
    resetDirtyTracker();
    if (cleanedBranch) {
      dirtyFieldsRef.current.full = true;
    }
    setActiveSectionCode('ALL');
    setFilterMode('all');
    setSearchQuery('');
    setViewMode('form');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(
      cleanedBranch
        ? `Started new IQAF-005 audit for ${cleanedBranch}`
        : 'Created a new blank IQAF-005 report'
    );
  };

  const handleCreateBlank = () => {
    handleCreateBlankForBranch();
  };

  const handleLoadSample = () => {
    const sample = createSampleInspection();
    sample.meta.reportSequence = computeNextBranchReportSequence(
      sample.meta.storeLocation,
      sample.meta.dateOfInspection,
      allKnownReportRecords,
      sample.id
    );
    setCustomBranchForReportId(null);
    setReport(sample);
    setActiveCollaboration(null);
    setHasUnsavedCloudChanges(true);
    setLastSyncedAt(null);
    setRemoteUpdateNotice(null);
    resetDirtyTracker();
    dirtyFieldsRef.current.full = true;
    setActiveSectionCode('ALL');
    setFilterMode('all');
    setSearchQuery('');
    setViewMode('form');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast('Sample store inspection loaded');
  };

  const handleJumpToSection = (target: string) => {
    setViewMode('form');
    setMobileNavOpen(false);
    if (target === 'HEADER') {
      setActiveSectionCode('ALL');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (target === 'SIGNOFF') {
      setActiveSectionCode('ALL');
      setTimeout(() => {
        document
          .getElementById('section-signoff')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      return;
    }
    if (target === 'ALL') {
      setActiveSectionCode('ALL');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setActiveSectionCode(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleJumpToItem = (itemNumber: number) => {
    setViewMode('form');
    setActiveSectionCode('ALL');
    setFilterMode('all');
    setSearchQuery('');
    setMobileNavOpen(false);
    setTimeout(() => {
      document
        .getElementById(`item-${itemNumber}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  // Filter sections & items based on active section, status filter, and search query
  const visibleSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CHECKLIST_SECTIONS.filter(
      (s) => activeSectionCode === 'ALL' || s.code === activeSectionCode
    )
      .map((section) => {
        const matchingItems = section.items.filter((item) => {
          const resp = report.responses[item.number] ?? createEmptyResponse();

          if (filterMode === 'unanswered' && resp.complied !== '') return false;
          if (filterMode === 'Yes' && resp.complied !== 'Yes') return false;
          if (filterMode === 'No' && resp.complied !== 'No') return false;
          if (filterMode === 'N/A' && resp.complied !== 'N/A') return false;
          if (filterMode === 'photos' && resp.photos.length === 0) return false;

          if (q) {
            const haystack = `${item.number} ${section.code} ${section.title} ${item.text} ${resp.deviation} ${resp.correctiveAction}`.toLowerCase();
            if (!haystack.includes(q)) return false;
          }

          return true;
        });

        return { ...section, items: matchingItems };
      })
      .filter((section) => section.items.length > 0);
  }, [activeSectionCode, filterMode, searchQuery, report.responses]);

  // Resolve active photo for lightbox
  const activeLightboxInfo = useMemo(() => {
    if (!lightboxState) return null;
    if (lightboxState.kind === 'current') {
      const resp = report.responses[lightboxState.itemNumber];
      const photo = resp?.photos.find((p) => p.id === lightboxState.photoId);
      if (!photo) return null;
      return {
        photo,
        itemNumber: lightboxState.itemNumber,
        itemText: lightboxState.itemText,
        readOnlyCaption: false,
      };
    }

    const rec = lightboxState.record;
    const activeMatch = report.responses[rec.itemNumber]?.photos.find(
      (p) => p.id === rec.id
    );
    return {
      photo: activeMatch ?? {
        id: rec.id,
        dataUrl: rec.dataUrl,
        caption: rec.caption,
        capturedAt: rec.capturedAt,
        fileName: rec.fileName,
      },
      itemNumber: rec.itemNumber,
      itemText: rec.itemText,
      readOnlyCaption: !activeMatch,
      storedRecord: rec,
    };
  }, [lightboxState, report.responses]);

  const activeSectionIdx = CHECKLIST_SECTIONS.findIndex(
    (s) => s.code === activeSectionCode
  );
  const effectiveReportSequence =
    report.meta.reportSequence ?? resolvedSequenceMap.get(report.id) ?? 1;
  const currentReportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    effectiveReportSequence
  );
  const normalizedStoreLocation = normalizeBranchName(report.meta.storeLocation);
  const isCustomBranchActive =
    customBranchForReportId === report.id ||
    (normalizedStoreLocation !== '' && !isPresetBranch(report.meta.storeLocation));
  const selectedBranchDropdownValue = isCustomBranchActive
    ? CUSTOM_BRANCH_OPTION
    : normalizedStoreLocation;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white">
      {/* Cloud Account / Sync Panel */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        {!authReady ? (
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Connecting…</span>
          </div>
        ) : user ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {user.displayName || user.email}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {cloudReports.length} online{' '}
                  {cloudReports.length === 1 ? 'report' : 'reports'} ·{' '}
                  {isAutoSaving || isSavingOnline ? (
                    <span className="text-amber-700 font-medium">
                      Auto-saving…
                    </span>
                  ) : hasUnsavedCloudChanges ? (
                    <span className="text-amber-700 font-medium">Unsaved</span>
                  ) : (
                    <span className="text-emerald-700 font-medium">
                      {autoSaveEnabled ? 'Auto-saved' : 'Synced'}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors shrink-0"
                title="Sign out of Google account"
                aria-label="Sign out of Google account"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleSaveCurrentReport}
                disabled={isSavingOnline}
                className="inline-flex items-center justify-center gap-1 h-8 px-2 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
              >
                {isSavingOnline ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Save className="w-3 h-3" />
                )}
                Save Online
              </button>
              <button
                type="button"
                onClick={handleCreateBlank}
                className="inline-flex items-center justify-center gap-1 h-8 px-2 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              >
                <FilePlus2 className="w-3 h-3" />
                New Report
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="truncate">Public Cloud Connected</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                {cloudReports.length} online{' '}
                {cloudReports.length === 1 ? 'report' : 'reports'} ·{' '}
                {isAutoSaving || isSavingOnline ? (
                  <span className="text-amber-700 font-medium">
                    Auto-saving…
                  </span>
                ) : hasUnsavedCloudChanges ? (
                  <span className="text-amber-700 font-medium">Unsaved</span>
                ) : (
                  <span className="text-emerald-700 font-medium">
                    {autoSaveEnabled ? 'Auto-saved' : 'Synced'}
                  </span>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleSaveCurrentReport}
                disabled={isSavingOnline}
                className="inline-flex items-center justify-center gap-1 h-8 px-2 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
              >
                {isSavingOnline ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Save className="w-3 h-3" />
                )}
                Save Online
              </button>
              <button
                type="button"
                onClick={handleCreateBlank}
                className="inline-flex items-center justify-center gap-1 h-8 px-2 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              >
                <FilePlus2 className="w-3 h-3" />
                New Report
              </button>
            </div>
            <button
              type="button"
              onClick={handleSignIn}
              disabled={isSigningIn}
              className="w-full inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 rounded-md transition-colors"
            >
              {isSigningIn ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <LogIn className="w-3 h-3" />
              )}
              Sign in with Google
            </button>
          </div>
        )}
        <div className="mt-2 pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold tracking-wide">
                {activeAccount?.username || 'USER'}
              </span>
              <span className="text-[11px] font-semibold text-slate-800 truncate">
                {getAccountInspectorName(activeAccount) ||
                  activeAccount?.department ||
                  'Signed In'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLockPin}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer shrink-0"
            title="Sign out or switch username account"
          >
            <LogOut className="w-3 h-3" />
            <span>Switch</span>
          </button>
        </div>
      </div>

      {/* Progress summary */}
      <div className="px-4 py-3.5 border-b border-slate-200">
        <div className="flex items-baseline justify-between text-xs">
          <span className="font-semibold text-slate-800">Audit Progress</span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {metrics.answered}/{TOTAL_ITEMS_COUNT} ({metrics.percent}%)
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-red-700 transition-all duration-200"
            style={{ width: `${metrics.percent}%` }}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 font-mono tabular-nums">
          <span className="text-emerald-700 font-medium">{metrics.yes} Yes</span>
          <span aria-hidden="true">·</span>
          <span className={metrics.no > 0 ? 'text-red-700 font-semibold' : ''}>
            {metrics.no} No
          </span>
          <span aria-hidden="true">·</span>
          <span>{metrics.na} N/A</span>
          {metrics.complianceRate !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-900 font-semibold">
                {metrics.complianceRate}%
              </span>
            </>
          )}
        </div>
      </div>

      {/* Navigation list */}
      <nav
        className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5"
        aria-label="Checklist sections"
      >
        <button
          type="button"
          onClick={() => {
            setViewMode('dashboard');
            setMobileNavOpen(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
            viewMode === 'dashboard'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <LayoutDashboard className="w-3.5 h-3.5" />
            Branch Dashboard
          </span>
          <span className="font-mono tabular-nums text-[11px] opacity-85">
            Rankings
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('reports');
            setMobileNavOpen(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
            viewMode === 'reports'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <FolderKanban className="w-3.5 h-3.5" />
            All Reports
          </span>
          <span className="font-mono tabular-nums text-[11px] opacity-85">
            {cloudReports.length + sharedReports.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleJumpToSection('ALL')}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
            viewMode === 'form' && activeSectionCode === 'ALL'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>Checklist Form ({SECTION_RANGE_LABEL})</span>
          <span className="font-mono tabular-nums opacity-80">{TOTAL_ITEMS_COUNT}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('summary');
            setMobileNavOpen(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
            viewMode === 'summary'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5" />
            Inspection Summary
          </span>
          {metrics.complianceRate !== null && (
            <span className="font-mono tabular-nums text-[11px] opacity-85">
              {metrics.complianceRate}%
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('photos');
            setMobileNavOpen(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
            viewMode === 'photos'
              ? 'bg-slate-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Images className="w-3.5 h-3.5" />
            Stored Photos
          </span>
          <span className="font-mono tabular-nums text-[11px] opacity-85">
            {totalUniqueStoredPhotos}
          </span>
        </button>

        <div className="pt-2 pb-1 px-2.5 text-[11px] font-semibold text-slate-400">
          Inspection Categories
        </div>

        {CHECKLIST_SECTIONS.map((section) => {
          const stat = metrics.bySection[section.code];
          const isActive =
            viewMode === 'form' && activeSectionCode === section.code;
          const isComplete = stat.total > 0 && stat.answered === stat.total;
          const completionPct =
            stat.total > 0 ? Math.round((stat.answered / stat.total) * 100) : 0;
          const ringRadius = 6;
          const ringCircumference = 2 * Math.PI * ringRadius;
          const ringDashOffset =
            ringCircumference - (completionPct / 100) * ringCircumference;
          const ringStrokeClass = isComplete
            ? stat.no > 0
              ? 'stroke-amber-600'
              : 'stroke-emerald-600'
            : completionPct > 0
              ? isActive
                ? 'stroke-red-700'
                : 'stroke-slate-700'
              : 'stroke-transparent';

          return (
            <button
              key={section.code}
              type="button"
              onClick={() => handleJumpToSection(section.code)}
              title={`${section.code}. ${section.title} — ${stat.answered}/${stat.total} completed (${completionPct}%)${stat.no > 0 ? `, ${stat.no} non-compliant` : ''}`}
              aria-label={`${section.code}. ${section.title}, ${completionPct}% complete (${stat.answered} of ${stat.total} items)`}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors text-left ${
                isActive
                  ? 'bg-red-50 text-red-900 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <svg
                  className="w-4 h-4 shrink-0 -rotate-90"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2"
                    className={isActive ? 'stroke-red-200' : 'stroke-slate-200'}
                  />
                  <circle
                    cx="8"
                    cy="8"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    className={`transition-all duration-300 ${ringStrokeClass}`}
                  />
                </svg>
                <span className="truncate">
                  <span className="font-mono font-semibold mr-1">
                    {section.code}.
                  </span>
                  {section.title}
                </span>
              </span>
              <span className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0">
                {stat.no > 0 && (
                  <span className="text-red-700 font-semibold">{stat.no}!</span>
                )}
                <span
                  className={
                    isComplete
                      ? 'text-emerald-700 font-semibold'
                      : completionPct > 0
                        ? isActive
                          ? 'text-red-800 font-medium'
                          : 'text-slate-600 font-medium'
                        : 'text-slate-400'
                  }
                >
                  {completionPct}%
                </span>
              </span>
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-slate-200 space-y-0.5">
          <button
            type="button"
            onClick={() => handleJumpToSection('SIGNOFF')}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <span>Sign-Off &amp; Signatures</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('report');
              setMobileNavOpen(false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-semibold transition-colors ${
              viewMode === 'report'
                ? 'bg-red-700 text-white'
                : 'text-red-700 hover:bg-red-50'
            }`}
          >
            <span>Report Preview &amp; PDF</span>
            <FileCheck2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </nav>
    </div>
  );

  const bottomRightToastStack =
    isNetworkOffline || toastMessage ? (
      <div className="no-print fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2 max-w-[calc(100vw-2.5rem)] pointer-events-none">
        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg"
          >
            {toastMessage}
          </div>
        )}
        {isNetworkOffline && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto flex items-start gap-2.5 bg-slate-900 text-white border border-amber-500/40 px-3.5 py-2.5 rounded-lg shadow-lg max-w-xs sm:max-w-sm"
          >
            <WifiOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white leading-tight">
                Network connection lost
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                Working offline — edits stay saved locally and will sync once
                reconnected.
              </div>
            </div>
          </div>
        )}
      </div>
    ) : null;

  // Public Read-Only Online Report View (accessible via QR code without PIN or login)
  if (isPublicViewOpen) {
    return (
      <>
        {isLoadingPublicReport ? (
          <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-6 text-center space-y-3">
            <Loader2 className="w-8 h-8 animate-spin text-red-700" />
            <div className="text-sm font-bold text-slate-900">
              Loading Online Report View…
            </div>
            <p className="text-xs text-slate-500">
              Fetching report compliance data, graphs, and photo proofs
            </p>
          </div>
        ) : (
          <PublicOnlineReportView
            report={report}
            isExportingPdf={isExporting}
            onExportPdf={handleExportPdf}
            onOpenQrModal={() => setIsQrModalOpen(true)}
            onInspectPhoto={(itemNumber, itemText, photo) =>
              setLightboxState({
                kind: 'current',
                itemNumber,
                itemText,
                photoId: photo.id,
              })
            }
            onExitPublicView={() => {
              setIsPublicViewOpen(false);
              clearUrlShareParams();
            }}
          />
        )}

        {lightboxState && activeLightboxInfo && (
          <PhotoLightbox
            photo={activeLightboxInfo.photo}
            itemNumber={activeLightboxInfo.itemNumber}
            itemText={activeLightboxInfo.itemText}
            readOnlyCaption={true}
            onClose={() => setLightboxState(null)}
          />
        )}

        {isQrModalOpen && (
          <PublicQrCodeModal
            report={report}
            isSyncingOnline={isSavingOnline || isAutoSaving}
            onSyncOnlineNow={handleSaveCurrentReport}
            onOpenPublicViewHere={() => setIsPublicViewOpen(true)}
            onClose={() => setIsQrModalOpen(false)}
          />
        )}

        {bottomRightToastStack}
      </>
    );
  }

  if (!isPinUnlocked) {
    return (
      <>
        {isRunningFromOfflineCache && (
          <header className="no-print sticky top-0 z-40">
            <OfflineShellHeaderBanner
              isNetworkOffline={isNetworkOffline}
              updateAvailable={appShellSnapshot.updateAvailable}
              isChecking={isCheckingAppUpdates}
              statusNote={shellUpdateNote}
              onCheckForUpdates={() => void handleCheckForAppUpdates()}
            />
          </header>
        )}
        <PinCodeGateScreen onUnlock={handleUnlockPin} />
        {bottomRightToastStack}
      </>
    );
  }

  if (!authReady) {
    return (
      <>
        {isRunningFromOfflineCache && (
          <header className="no-print sticky top-0 z-40">
            <OfflineShellHeaderBanner
              isNetworkOffline={isNetworkOffline}
              updateAvailable={appShellSnapshot.updateAvailable}
              isChecking={isCheckingAppUpdates}
              statusNote={shellUpdateNote}
              onCheckForUpdates={() => void handleCheckForAppUpdates()}
            />
          </header>
        )}
        <AuthGateScreen
          mode="loading"
          isSigningIn={false}
          errorMessage={authError}
          hasPendingShareLink={Boolean(
            pendingShareLinkToken || pendingDirectReportId
          )}
          onSignIn={handleSignIn}
        />
        {bottomRightToastStack}
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 print-reset-layout">
      {/* =================================================================== */}
      {/* TOP NAVIGATION BAR (Strict 3-Zone Contract + Offline Cache Banner)  */}
      {/* =================================================================== */}
      <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200">
        {isRunningFromOfflineCache && (
          <OfflineShellHeaderBanner
            isNetworkOffline={isNetworkOffline}
            updateAvailable={appShellSnapshot.updateAvailable}
            isChecking={isCheckingAppUpdates}
            statusNote={shellUpdateNote}
            onCheckForUpdates={() => void handleCheckForAppUpdates()}
          />
        )}
        <div className="h-14 px-4 lg:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="lg:hidden p-1.5 -ml-1.5 rounded-md text-slate-600 hover:bg-slate-100"
            aria-label="Open section menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setViewMode('form');
              setActiveSectionCode('ALL');
            }}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            IQAF-005 Inspection
          </a>
        </div>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => {
              setViewMode('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'dashboard'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('reports');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'reports'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Reports
          </button>
          <button
            type="button"
            onClick={() => setViewMode('form')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'form'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Checklist
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('summary');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'summary'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Summary
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('photos');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'photos'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Photos
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('report');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'report'
                ? 'border-red-700 text-slate-950 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Preview
          </button>
        </nav>

        {/* Zone 3: Real-Time Network/Sync Status & Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <NetworkStatusIndicator
            isSignedIn={true}
            isSigningIn={isSigningIn}
            isSavingOnline={isSavingOnline || isAutoSaving}
            hasUnsavedCloudChanges={hasUnsavedCloudChanges}
            lastSaveError={lastCloudSaveError}
            uploadingPhotoCount={photoSyncCounts.uploading}
            failedPhotoCount={photoSyncCounts.failed}
            localOnlyPhotoCount={photoSyncCounts.localOnly}
            queuedOtherReportsPhotoCount={otherReportsPendingPhotoCount}
            totalPhotosCount={indexedPhotos.length}
            lastSyncedAt={lastSyncedAt}
            autoSaveEnabled={autoSaveEnabled}
            onToggleAutoSave={handleToggleAutoSave}
            hdUploadsEnabled={hdUploadsEnabled}
            onToggleHdUploads={handleToggleHdUploads}
            backgroundSync={backgroundSyncState}
            onSaveOnline={handleSaveCurrentReport}
            onRetryFailedPhotos={retryAllFailedPhotos}
            onSignIn={handleSignIn}
            onConnectivityChange={(online) => {
              setIsNetworkOffline(!online);
              if (online) {
                setShellUpdateNote(null);
                showToast('Connection restored — syncing online');
                void backgroundSyncServiceRef.current?.triggerSync('online');
                if (autoSaveEnabled && hasUnsavedCloudChanges) {
                  void runCloudAutosave(user);
                }
              }
            }}
          />
          <button
            type="button"
            onClick={() => setIsDriveModalOpen(true)}
            title="Google Drive Archive — Auto-upload & organize downloaded reports and uploaded photos"
            className={`inline-flex items-center gap-1.5 px-3 h-9 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isDriveConnected
                ? 'text-emerald-900 bg-emerald-50 border-emerald-300 hover:bg-emerald-100'
                : 'text-slate-800 bg-white border-slate-300 hover:bg-slate-50'
            }`}
          >
            {isUploadingToDrive ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
            ) : (
              <HardDrive
                className={`w-3.5 h-3.5 ${
                  isDriveConnected ? 'text-emerald-700' : 'text-slate-600'
                }`}
              />
            )}
            <span className="hidden sm:inline">
              {isUploadingToDrive
                ? 'Drive Syncing…'
                : isDriveConnected
                  ? 'Google Drive'
                  : 'Connect Drive'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setIsQrModalOpen(true)}
            title="Public Read-Only Online Report & Graphs QR Code"
            className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <QrCode className="w-3.5 h-3.5 text-red-700" />
            <span className="hidden sm:inline">QR Code</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isExporting ? 'Exporting…' : 'Export PDF'}</span>
          </button>
        </div>
        </div>
      </header>

      {/* Mobile View Switcher bar (visible < md) */}
      <div className="no-print md:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-1 overflow-x-auto">
        {(
          [
            { id: 'reports', label: 'Reports' },
            { id: 'form', label: 'Checklist' },
            { id: 'summary', label: 'Summary' },
            { id: 'photos', label: 'Photos' },
            { id: 'report', label: 'Preview' },
          ] as { id: ViewMode; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setViewMode(tab.id)}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              viewMode === tab.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Mobile Sidebar Slide-over */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-50 lg:hidden bg-slate-950/50 flex"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-white shadow-xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900">
                Checklist Navigation
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{sidebarContent}</div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MAIN WORKSPACE BODY                                                 */}
      {/* =================================================================== */}
      <div className="flex-1 flex min-h-0 print-reset-layout">
        {/* Desktop Sidebar */}
        <aside className="no-print hidden lg:block w-[264px] shrink-0 border-r border-slate-200 bg-white sticky top-14 h-[calc(100vh-3.5rem)]">
          {sidebarContent}
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0">
          {storageWarning && (
            <div className="no-print bg-amber-50 border-b border-amber-200 px-6 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-3">
              <span>{storageWarning}</span>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                className="text-amber-800 hover:text-amber-950"
                aria-label="Dismiss warning"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Incoming share link sign-in prompt when recipient is signed out */}
          {authReady &&
            !user &&
            (pendingShareLinkToken || pendingDirectReportId) && (
              <div className="no-print bg-slate-900 text-white px-6 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <Link2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Someone shared an IQAF-005 Store Inspection Report with you.
                    Sign in with Google to open it.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSignIn}
                    disabled={isSigningIn}
                    className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                  >
                    {isSigningIn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogIn className="w-3.5 h-3.5" />
                    )}
                    Sign in with Google
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingShareLinkToken(null);
                      setPendingDirectReportId(null);
                      clearUrlShareParams();
                    }}
                    className="p-1 text-slate-400 hover:text-white"
                    aria-label="Dismiss share link prompt"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

          {isClaimingShareLink && (
            <div className="no-print bg-slate-100 border-b border-slate-200 px-6 py-2.5 text-xs text-slate-700 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
              <span>Opening shared inspection report…</span>
            </div>
          )}

          {/* Read-only shared report banner */}
          {activeCollaboration && activeCollaboration.accessRole === 'viewer' && (
            <div className="no-print bg-slate-100 border-b border-slate-200 px-6 py-2.5 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-slate-600 shrink-0" />
                <span>
                  Shared by <strong>{activeCollaboration.ownerName}</strong> ·{' '}
                  <strong>View Only</strong> — you can inspect, preview, and
                  export PDF/Excel, or duplicate to make edits.
                </span>
              </div>
              <button
                type="button"
                disabled={isSavingOnline}
                onClick={handleDuplicateCurrentReport}
                className="inline-flex items-center gap-1.5 px-3 h-7 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
              >
                <CopyPlus className="w-3.5 h-3.5" />
                Duplicate to Edit
              </button>
            </div>
          )}

          {/* Live sync conflict banner when a collaborator saved a newer version */}
          {remoteUpdateNotice && (
            <div className="no-print bg-amber-50 border-b border-amber-200 px-6 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>{remoteUpdateNotice.editorName}</strong> saved a newer
                  version (v{remoteUpdateNotice.version}) while you had unsaved
                  edits.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePullLatestRemoteReport}
                  className="px-3 h-7 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-md transition-colors whitespace-nowrap"
                >
                  Pull Latest
                </button>
                <button
                  type="button"
                  onClick={() => setRemoteUpdateNotice(null)}
                  className="px-2.5 h-7 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md transition-colors whitespace-nowrap"
                >
                  Keep My Edits
                </button>
              </div>
            </div>
          )}

          {viewMode === 'dashboard' ? (
            <BranchDashboardView
              currentReport={report}
              cloudReports={cloudReports}
              sharedReports={sharedReports}
              localReports={localReports}
              loadingCloudReports={loadingCloudReports}
              busyReportId={busyReportId}
              onStartAuditForBranch={handleCreateBlankForBranch}
              onLoadSampleReport={handleLoadSample}
              onOpenReportsLibrary={() => {
                setViewMode('reports');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenCurrentReport={() => {
                setViewMode('form');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onEditCloudReport={handleEditCloudReport}
              onPreviewCloudReport={handlePreviewCloudReport}
              onDownloadCloudReportPdf={handleDownloadCloudReportPdf}
              onDownloadCloudReportExcel={handleDownloadCloudReportExcel}
              onDownloadCloudReportDocx={handleDownloadCloudReportDocx}
              onDeleteCloudReport={handleDeleteCloudReport}
              onLeaveSharedReport={handleLeaveSharedReport}
              onEditLocalReport={(entry) => {
                setCustomBranchForReportId(null);
                setReport(withResolvedSequence(entry));
                setActiveCollaboration(null);
                setHasUnsavedCloudChanges(true);
                setLastSyncedAt(null);
                setRemoteUpdateNotice(null);
                resetDirtyTracker();
                dirtyFieldsRef.current.full = true;
                setViewMode('form');
                window.scrollTo({ top: 0, behavior: 'smooth' });
                showToast('Loaded local snapshot for editing');
              }}
              onDownloadLocalReportPdf={async (entry) => {
                setIsExporting(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } = await exportInspectionToPdf(
                    resolved,
                    exportOptions
                  );
                  showToast('PDF downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/pdf',
                    'PDF report'
                  );
                } finally {
                  setIsExporting(false);
                }
              }}
              onDownloadLocalReportExcel={async (entry) => {
                setIsExportingExcel(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } =
                    await exportInspectionToExcel(resolved);
                  showToast('Excel (.xlsx) report downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    'Excel (.xlsx) report'
                  );
                } finally {
                  setIsExportingExcel(false);
                }
              }}
              onDownloadLocalReportDocx={async (entry) => {
                setIsExportingDocx(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } = await exportInspectionToDocx(
                    resolved,
                    exportOptions
                  );
                  showToast('Word (.docx) report downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    'Word (.docx) report'
                  );
                } finally {
                  setIsExportingDocx(false);
                }
              }}
              onDeleteLocalReport={handleDeleteLocalReport}
              onDiscardCurrentDraft={handleDiscardCurrentDraft}
            />
          ) : viewMode === 'reports' ? (
            <ReportsLibraryView
              user={user}
              authReady={authReady}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              isSigningIn={isSigningIn}
              currentReport={report}
              activeCollaboration={activeCollaboration}
              hasUnsavedCloudChanges={hasUnsavedCloudChanges}
              isSavingOnline={isSavingOnline}
              cloudReports={cloudReports}
              sharedReports={sharedReports}
              loadingCloudReports={loadingCloudReports}
              localReports={localReports}
              busyReportId={busyReportId}
              isExportingMergedPdf={isExportingMergedPdf}
              mergedPdfProgress={mergedPdfProgress}
              exportOptions={exportOptions}
              onChangeExportOptions={setExportOptions}
              onCreateNewReport={handleCreateBlank}
              onLoadSampleReport={handleLoadSample}
              onDownloadBlankPdf={handleDownloadBlankPdf}
              onDownloadBlankExcel={handleDownloadBlankExcel}
              onDownloadBlankDocx={handleDownloadBlankDocx}
              onSaveCurrentReport={handleSaveCurrentReport}
              onShareCloudReport={(summary) => setShareModalReportId(summary.id)}
              onDuplicateCloudReport={handleDuplicateCloudReport}
              onLeaveSharedReport={handleLeaveSharedReport}
              onEditCloudReport={handleEditCloudReport}
              onPreviewCloudReport={handlePreviewCloudReport}
              onDownloadCloudReportPdf={handleDownloadCloudReportPdf}
              onDownloadCloudReportExcel={handleDownloadCloudReportExcel}
              onDownloadCloudReportDocx={handleDownloadCloudReportDocx}
              onEmailCloudReport={handleEmailCloudReport}
              onDeleteCloudReport={handleDeleteCloudReport}
              onExportMergedPdf={handleExportMergedPdf}
              onEditLocalReport={(entry) => {
                setCustomBranchForReportId(null);
                setReport(withResolvedSequence(entry));
                setActiveCollaboration(null);
                setHasUnsavedCloudChanges(true);
                setLastSyncedAt(null);
                setRemoteUpdateNotice(null);
                resetDirtyTracker();
                dirtyFieldsRef.current.full = true;
                setViewMode('form');
                window.scrollTo({ top: 0, behavior: 'smooth' });
                showToast('Loaded local snapshot for editing');
              }}
              onUploadLocalReportToCloud={handleUploadLocalReportToCloud}
              onDownloadLocalReportPdf={async (entry) => {
                setIsExporting(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } = await exportInspectionToPdf(
                    resolved,
                    exportOptions
                  );
                  showToast('PDF downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/pdf',
                    'PDF report'
                  );
                } finally {
                  setIsExporting(false);
                }
              }}
              onDownloadLocalReportExcel={async (entry) => {
                setIsExportingExcel(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } =
                    await exportInspectionToExcel(resolved);
                  showToast('Excel (.xlsx) report downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    'Excel (.xlsx) report'
                  );
                } finally {
                  setIsExportingExcel(false);
                }
              }}
              onDownloadLocalReportDocx={async (entry) => {
                setIsExportingDocx(true);
                try {
                  const resolved = withResolvedSequence(entry);
                  const { blob, fileName } = await exportInspectionToDocx(
                    resolved,
                    exportOptions
                  );
                  showToast('Word (.docx) report downloaded');
                  autoUploadDownloadedReportToDrive(
                    resolved,
                    blob,
                    fileName,
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    'Word (.docx) report'
                  );
                } finally {
                  setIsExportingDocx(false);
                }
              }}
              onEmailLocalReport={(entry) =>
                setEmailReportTarget(withResolvedSequence(entry))
              }
              onDeleteLocalReport={handleDeleteLocalReport}
              onResolveReportForComparison={handleResolveReportForComparison}
              onOpenReportHistory={(repId, src) =>
                void handleOpenChecklistHistory(repId, src)
              }
            />
          ) : viewMode === 'summary' ? (
            <InspectionSummaryView
              report={report}
              totalStoredPhotosCount={totalUniqueStoredPhotos}
              readOnly={isReadOnlyViewer}
              hasUnsavedCloudChanges={hasUnsavedCloudChanges}
              isNetworkOffline={isNetworkOffline}
              isSavingOnline={isSavingOnline || isAutoSaving}
              pendingPhotoSyncCount={
                photoSyncCounts.localOnly + photoSyncCounts.failed
              }
              lastSyncedAt={lastSyncedAt}
              onSaveOnline={handleSaveCurrentReport}
              onJumpToSection={handleJumpToSection}
              onJumpToItem={handleJumpToItem}
              onUpdateSignOff={(
                slot: SignOffRoleKey,
                next: SignOffEntry
              ) =>
                mutateReport(
                  (prev) => ({
                    ...prev,
                    updatedAt: new Date().toISOString(),
                    signOffs: { ...prev.signOffs, [slot]: next },
                  }),
                  { signOffKey: slot }
                )
              }
              onOpenReportPreview={() => {
                setViewMode('report');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenPhotoVault={() => {
                setViewMode('photos');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenQrModal={() => setIsQrModalOpen(true)}
              onExportPdf={handleExportPdf}
              onExportExcel={handleExportExcel}
              onExportDocx={handleExportDocx}
              onEmailReport={() => setEmailReportTarget(report)}
              isExporting={isExporting}
              isExportingExcel={isExportingExcel}
              isExportingDocx={isExportingDocx}
              onInspectPhoto={(itemNumber, itemText, photo) =>
                setLightboxState({
                  kind: 'current',
                  itemNumber,
                  itemText,
                  photoId: photo.id,
                })
              }
            />
          ) : viewMode === 'photos' ? (
            <PhotoVaultView
              report={report}
              storedPhotos={combinedStoredPhotos}
              hdUploadsEnabled={hdUploadsEnabled}
              onToggleHdUploads={handleToggleHdUploads}
              onOpenCameraForItem={openCameraForItem}
              onAttachPhotosToItem={attachPhotosToItem}
              onRetryPhotoUpload={retryPhotoUpload}
              onUpdateCurrentPhotoCaption={updatePhotoCaption}
              onDeleteStoredPhoto={deleteStoredPhotoRecord}
              onBulkDeleteStoredPhotos={bulkDeleteStoredPhotos}
              onBulkRecaptionStoredPhotos={bulkRecaptionStoredPhotos}
              onInspectStoredPhoto={(record) =>
                setLightboxState({ kind: 'stored', record })
              }
              onReattachStoredPhoto={reattachStoredPhotoToChecklist}
              onShowUploadDiagnostics={() => setDiagnosticsOverlayOpen(true)}
            />
          ) : viewMode === 'report' ? (
            <ReportPreview
              report={report}
              exportOptions={exportOptions}
              onChangeExportOptions={setExportOptions}
              onOpenQrModal={() => setIsQrModalOpen(true)}
              onExportPdf={handleExportPdf}
              onExportExcel={handleExportExcel}
              onExportDocx={handleExportDocx}
              onDownloadBlankPdf={handleDownloadBlankPdf}
              onDownloadBlankExcel={handleDownloadBlankExcel}
              onDownloadBlankDocx={handleDownloadBlankDocx}
              onEmailReport={() => setEmailReportTarget(report)}
              isExporting={isExporting}
              isExportingExcel={isExportingExcel}
              isExportingDocx={isExportingDocx}
              onBackToForm={() => setViewMode('form')}
              onInspectPhoto={(itemNumber, itemText, photo) =>
                setLightboxState({
                  kind: 'current',
                  itemNumber,
                  itemText,
                  photoId: photo.id,
                })
              }
            />
          ) : (
            <div className="max-w-[1060px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
              {/* Inspection Header & Metadata Form Card */}
              <section className="bg-white border border-slate-200 rounded-xl">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-center gap-4">
                    <JiangNanLogo />
                    <div className="border-l border-slate-200 pl-4">
                      <h1 className="text-lg font-bold text-slate-950 leading-tight">
                        Store Inspection Checklist
                      </h1>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        Basis: {report.meta.documentationNo} (Rev.{' '}
                        {report.meta.revisionNo}) · {TOTAL_ITEMS_COUNT} Compliance Items
                      </div>
                      <div className="text-xs font-mono font-semibold text-slate-800 mt-0.5 tabular-nums">
                        Report No.: {currentReportNo}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:items-end gap-2 shrink-0">
                    {(() => {
                      const updatedMs = report.updatedAt
                        ? Date.parse(report.updatedAt)
                        : NaN;
                      const syncedMs = lastSyncedAt
                        ? Date.parse(lastSyncedAt)
                        : NaN;
                      const useSyncedTs =
                        !hasUnsavedCloudChanges &&
                        Number.isFinite(syncedMs) &&
                        (!Number.isFinite(updatedMs) || syncedMs >= updatedMs);
                      const effectiveIso = useSyncedTs
                        ? lastSyncedAt
                        : report.updatedAt || lastSyncedAt;
                      const relText = formatRelativeTime(
                        effectiveIso,
                        relativeNowMs
                      );
                      const isSyncedState =
                        !hasUnsavedCloudChanges &&
                        !isNetworkOffline;
                      const fullClock =
                        effectiveIso && Number.isFinite(Date.parse(effectiveIso))
                          ? new Date(effectiveIso).toLocaleString()
                          : '';
                      return (
                        <div
                          title={
                            fullClock
                              ? `Last modified: ${fullClock} (${isSyncedState ? 'Synced to cloud' : 'Saved locally'})`
                              : 'Last modified timestamp'
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums self-start sm:self-end"
                        >
                          <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            Last modified{' '}
                            <span className="font-medium text-slate-700">
                              {relText}
                            </span>
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span
                            className={
                              isSyncedState
                                ? 'text-emerald-700 font-medium'
                                : 'text-amber-700 font-medium'
                            }
                          >
                            {isSyncedState ? 'Synced to cloud' : 'Saved locally'}
                          </span>
                        </div>
                      );
                    })()}
                    {/* Live Multi-Inspector Real-Time Presence Strip */}
                    {(() => {
                      const otherInspectors = liveInspectors.filter(
                        (p) => p.sessionId !== CLIENT_SESSION_ID
                      );
                      const totalLive = Math.max(1, liveInspectors.length);
                      const isLiveConnected =
                        realtimeStatus === 'connected' && !isNetworkOffline;
                      const isReconnecting =
                        realtimeStatus === 'reconnecting' ||
                        realtimeStatus === 'connecting';

                      return (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <div
                            title={
                              otherInspectors.length > 0
                                ? `Live inspectors on this report: ${liveInspectors
                                    .map((p) =>
                                      p.sessionId === CLIENT_SESSION_ID
                                        ? `${p.inspectorName} (You)`
                                        : p.activeItemNumber
                                          ? `${p.inspectorName} (Item #${p.activeItemNumber})`
                                          : p.inspectorName
                                    )
                                    .join(', ')}`
                                : isLiveConnected
                                  ? 'Real-time WebSocket sync connected — edits broadcast immediately to other inspectors'
                                  : 'Reconnecting to real-time sync server'
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 h-6 rounded-md border text-[11px] font-medium ${
                              isLiveConnected
                                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                                : isReconnecting
                                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                                  : 'bg-slate-100 border-slate-200 text-slate-600'
                            }`}
                          >
                            <Radio
                              className={`w-3 h-3 shrink-0 ${
                                isLiveConnected
                                  ? 'text-emerald-600 animate-pulse'
                                  : isReconnecting
                                    ? 'text-amber-600 animate-pulse'
                                    : 'text-slate-400'
                              }`}
                            />
                            <span>
                              {isLiveConnected
                                ? 'Real-Time Sync'
                                : isReconnecting
                                  ? 'Reconnecting…'
                                  : 'Offline'}
                            </span>
                            {isLiveConnected && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="text-emerald-300"
                                >
                                  ·
                                </span>
                                <Users className="w-3 h-3 text-emerald-700 shrink-0" />
                                <span className="tabular-nums font-semibold">
                                  {totalLive}{' '}
                                  {totalLive === 1 ? 'inspector' : 'inspectors'}
                                </span>
                              </>
                            )}
                          </div>

                          {otherInspectors.length > 0 && (
                            <div className="inline-flex items-center -space-x-1.5">
                              {otherInspectors.slice(0, 4).map((peer) => {
                                const initials = peer.inspectorName
                                  .split(/\s+/)
                                  .filter(Boolean)
                                  .slice(0, 2)
                                  .map((s) => s[0]?.toUpperCase() ?? '')
                                  .join('') || 'IN';
                                return (
                                  <span
                                    key={peer.sessionId}
                                    title={
                                      peer.activeItemNumber
                                        ? `${peer.inspectorName} · viewing Item #${peer.activeItemNumber}`
                                        : `${peer.inspectorName} · viewing live`
                                    }
                                    className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-bold text-white ring-2 ring-white shadow-xs"
                                    style={{ backgroundColor: peer.color }}
                                  >
                                    {initials}
                                  </span>
                                );
                              })}
                              {otherInspectors.length > 4 && (
                                <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-bold text-slate-700 bg-slate-200 ring-2 ring-white">
                                  +{otherInspectors.length - 4}
                                </span>
                              )}
                            </div>
                          )}

                          {lastLiveActivity && (
                            <span className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded truncate max-w-[260px]">
                              <strong>{lastLiveActivity.editorName}</strong>{' '}
                              {lastLiveActivity.summary}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!isReadOnlyViewer && (
                      <button
                        type="button"
                        onClick={handleSaveCurrentReport}
                        disabled={isSavingOnline}
                        className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
                      >
                        {isSavingOnline ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        {isSavingOnline ? 'Saving…' : 'Save Online'}
                      </button>
                    )}
                    {user && (!activeCollaboration || activeCollaboration.accessRole === 'owner') && (
                      <button
                        type="button"
                        onClick={handleShareCurrentReport}
                        disabled={isSavingOnline}
                        className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Share2 className="w-3.5 h-3.5 text-slate-600" />
                        Share
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void handleOpenChecklistHistory(report.id, 'current')
                      }
                      className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                      title="View checklist version history & restore previous versions"
                    >
                      <History className="w-3.5 h-3.5 text-slate-600" />
                      History
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateBlank}
                      className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
                      New Report
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadSample}
                      className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-slate-500" />
                      Sample
                    </button>
                    <BlankSheetMenuButton
                      size="sm"
                      onDownloadBlankPdf={handleDownloadBlankPdf}
                      onDownloadBlankExcel={handleDownloadBlankExcel}
                      onDownloadBlankDocx={handleDownloadBlankDocx}
                    />
                    </div>
                  </div>
                </div>

                {/* Metadata Inputs matching PDF Header Table */}
                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                  <label className="block lg:col-span-2">
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Date of Inspection
                    </span>
                    <input
                      type="date"
                      value={report.meta.dateOfInspection}
                      onChange={(e) =>
                        updateMeta('dateOfInspection', e.target.value)
                      }
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                  </label>

                  <div className="block lg:col-span-2">
                    <label className="block">
                      <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Store Location / Branch
                      </span>
                      <select
                        value={selectedBranchDropdownValue}
                        disabled={isReadOnlyViewer}
                        onChange={(e) => handleSelectBranch(e.target.value)}
                        className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                      >
                        <option value="">Select branch…</option>
                        <optgroup label="Store Branches">
                          {STORE_BRANCHES.map((branch) => (
                            <option key={branch} value={branch}>
                              {branch}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="Corporate &amp; Support">
                          {FACILITY_BRANCHES.map((facility) => (
                            <option key={facility} value={facility}>
                              {facility}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="Other">
                          <option value={CUSTOM_BRANCH_OPTION}>Custom…</option>
                        </optgroup>
                      </select>
                    </label>
                    {isCustomBranchActive && (
                      <input
                        type="text"
                        maxLength={200}
                        disabled={isReadOnlyViewer}
                        value={report.meta.storeLocation}
                        onChange={(e) => handleCustomBranchChange(e.target.value)}
                        placeholder="Enter custom branch name"
                        className="mt-2 w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                      />
                    )}
                    <div className="mt-1 text-[11px] font-mono text-slate-500 tabular-nums truncate">
                      {normalizedStoreLocation
                        ? `Auto #${String(effectiveReportSequence).padStart(3, '0')} · ${currentReportNo}`
                        : 'Select a branch to auto-number'}
                    </div>
                  </div>

                  <label className="block lg:col-span-2">
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Inspected By
                    </span>
                    <input
                      type="text"
                      maxLength={160}
                      value={report.meta.inspectedBy}
                      onChange={(e) =>
                        updateMeta('inspectedBy', e.target.value)
                      }
                      placeholder="Inspector full name"
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                    {activeAccount && (
                      <span className="mt-1 block text-[11px] text-slate-500 truncate">
                        Auto-assigned ({activeAccount.username}):{' '}
                        {getAccountInspectorName(activeAccount)}
                      </span>
                    )}
                  </label>

                  <label className="block lg:col-span-3">
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Time of Inspection (Started)
                    </span>
                    <input
                      type="time"
                      value={report.meta.timeOfInspection}
                      onChange={(e) =>
                        updateMeta('timeOfInspection', e.target.value)
                      }
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                  </label>

                  <div className="block lg:col-span-3">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="time-inspection-ended"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Time Inspection Ended (Optional)
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isReadOnlyViewer}
                          onClick={() =>
                            updateMeta(
                              'timeOfInspectionEnded',
                              getCurrentTimeString()
                            )
                          }
                          className="text-[11px] font-semibold text-red-700 hover:text-red-800 hover:underline disabled:opacity-50 whitespace-nowrap"
                        >
                          Set Now
                        </button>
                        {report.meta.timeOfInspectionEnded && (
                          <button
                            type="button"
                            disabled={isReadOnlyViewer}
                            onClick={() =>
                              updateMeta('timeOfInspectionEnded', '')
                            }
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline disabled:opacity-50 whitespace-nowrap"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      id="time-inspection-ended"
                      type="time"
                      disabled={isReadOnlyViewer}
                      value={report.meta.timeOfInspectionEnded ?? ''}
                      onChange={(e) =>
                        updateMeta('timeOfInspectionEnded', e.target.value)
                      }
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 tabular-nums disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                  </div>
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 rounded-b-xl space-y-1">
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    {HOW_TO_FILL_INSTRUCTION}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-700">
                    <span>{IQAF_BASIS_STATEMENT}</span>
                    <span className="font-mono font-bold text-slate-900">{REPORT_CC_LINE}</span>
                  </div>
                </div>
              </section>

              {/* Live Summary & Cloud Status Strip inside Form */}
              <section className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                  <span>
                    Score:{' '}
                    <strong className="font-mono font-bold text-slate-950">
                      {metrics.complianceRate !== null
                        ? `${metrics.complianceRate}%`
                        : '—'}
                    </strong>
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    Checked:{' '}
                    <strong className="font-mono font-semibold text-slate-900">
                      {metrics.answered}/{TOTAL_ITEMS_COUNT}
                    </strong>
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    Yes:{' '}
                    <strong className="font-mono font-semibold text-emerald-700">
                      {metrics.yes}
                    </strong>
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    Deviations (No):{' '}
                    <strong className="font-mono font-semibold text-red-700">
                      {metrics.no}
                    </strong>
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    Photos:{' '}
                    <strong className="font-mono font-semibold text-slate-900">
                      {metrics.totalPhotos}
                    </strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('summary');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="font-semibold text-red-700 hover:underline whitespace-nowrap"
                  >
                    Open Full Summary
                  </button>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('reports');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="font-semibold text-slate-700 hover:text-slate-950 hover:underline whitespace-nowrap"
                  >
                    Online Reports ({cloudReports.length})
                  </button>
                </div>
              </section>

              {/* Search & Filter Toolbar */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search items, sections, or findings…"
                    className="w-full h-9 pl-9 pr-8 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
                  {(
                    [
                      { id: 'all', label: `All (${TOTAL_ITEMS_COUNT})` },
                      {
                        id: 'unanswered',
                        label: `Pending (${metrics.unanswered})`,
                      },
                      { id: 'Yes', label: `Yes (${metrics.yes})` },
                      { id: 'No', label: `No (${metrics.no})` },
                      { id: 'N/A', label: `N/A (${metrics.na})` },
                      { id: 'photos', label: `Photos (${metrics.totalPhotos})` },
                    ] as { id: FilterMode; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterMode(tab.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        filterMode === tab.id
                          ? 'bg-white text-slate-950 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Active single-section banner */}
              {activeSectionCode !== 'ALL' && (
                <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-xs">
                  <span className="text-slate-600">
                    Showing Section{' '}
                    <strong className="text-slate-900">
                      {activeSectionCode}
                    </strong>{' '}
                    only
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveSectionCode('ALL')}
                    className="font-semibold text-red-700 hover:underline whitespace-nowrap"
                  >
                    Show all {TOTAL_SECTIONS_COUNT} sections
                  </button>
                </div>
              )}

              {/* Checklist Sections */}
              {visibleSections.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                  <p className="text-sm font-semibold text-slate-800">
                    No inspection items match your current filter
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Try clearing the search query or switching back to All
                    items.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('all');
                      setSearchQuery('');
                      setActiveSectionCode('ALL');
                    }}
                    className="mt-4 px-4 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {visibleSections.map((section) => {
                    const stat = metrics.bySection[section.code];
                    return (
                      <section
                        key={section.code}
                        id={`section-${section.code}`}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                      >
                        <div className="bg-slate-100 border-b border-slate-200 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-baseline gap-2.5 min-w-0">
                            <h2 className="text-sm font-bold text-slate-900">
                              {section.code}. {section.title}
                            </h2>
                            <span className="text-xs font-mono text-slate-500 tabular-nums">
                              {stat.answered}/{stat.total} answered
                              {stat.no > 0 ? ` · ${stat.no} No` : ''}
                              {stat.photos > 0
                                ? ` · ${stat.photos} ${stat.photos === 1 ? 'photo' : 'photos'}`
                                : ''}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => markSectionAllYes(section.code)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-emerald-300 hover:text-emerald-800 hover:bg-emerald-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                            title="Mark unanswered items in this section as Yes"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Mark Section Yes
                          </button>
                        </div>

                        <div>
                          {section.items.map((item) => {
                            const itemRemoteEditors = liveInspectors.filter(
                              (peer) =>
                                peer.sessionId !== CLIENT_SESSION_ID &&
                                peer.activeItemNumber === item.number
                            );
                            return (
                              <InspectionItemRow
                                key={item.number}
                                item={item}
                                response={
                                  report.responses[item.number] ??
                                  createEmptyResponse()
                                }
                                hdUploadsEnabled={hdUploadsEnabled}
                                remoteEditors={itemRemoteEditors}
                                recentRemoteEdit={
                                  recentRemoteEdits[item.number] ?? null
                                }
                                onFocusItem={() =>
                                  realtimeSync.updateFocus(
                                    item.number,
                                    item.sectionCode
                                  )
                                }
                                onChange={(next) =>
                                  updateItemResponse(item.number, next)
                                }
                                onOpenCamera={() =>
                                  openCameraForItem(item.number)
                                }
                                onAddPhotos={(added) =>
                                  attachPhotosToItem(item.number, added)
                                }
                                onRetryPhotoUpload={(photoId) =>
                                  retryPhotoUpload(item.number, photoId)
                                }
                                onRemovePhoto={(photoId) =>
                                  void removePhotoFromItemAndStorage(
                                    item.number,
                                    photoId
                                  )
                                }
                                onUpdatePhotoCaption={(photoId, caption) =>
                                  updatePhotoCaption(
                                    item.number,
                                    photoId,
                                    caption
                                  )
                                }
                                onInspectPhoto={(photo) =>
                                  setLightboxState({
                                    kind: 'current',
                                    itemNumber: item.number,
                                    itemText: item.text,
                                    photoId: photo.id,
                                  })
                                }
                                onShowUploadDiagnostics={() =>
                                  setDiagnosticsOverlayOpen(true)
                                }
                              />
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}

              {/* Section-to-section stepping buttons when focused on 1 section */}
              {activeSectionCode !== 'ALL' && activeSectionIdx >= 0 && (
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    disabled={activeSectionIdx === 0}
                    onClick={() =>
                      handleJumpToSection(
                        CHECKLIST_SECTIONS[activeSectionIdx - 1].code
                      )
                    }
                    className="px-4 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors"
                  >
                    Previous Section
                  </button>
                  {activeSectionIdx < CHECKLIST_SECTIONS.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToSection(
                          CHECKLIST_SECTIONS[activeSectionIdx + 1].code
                        )
                      }
                      className="px-4 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                    >
                      Next: {CHECKLIST_SECTIONS[activeSectionIdx + 1].code}.{' '}
                      {CHECKLIST_SECTIONS[activeSectionIdx + 1].title}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleJumpToSection('SIGNOFF')}
                      className="px-4 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors"
                    >
                      Proceed to Sign-Off
                    </button>
                  )}
                </div>
              )}

              {/* Photo Proof Summary Gallery (when photos attached) */}
              {indexedPhotos.length > 0 && (
                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Attached Photo Proofs ({indexedPhotos.length})
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {user
                          ? `Auto-saved locally & auto-synced to cloud (${hdUploadsEnabled ? 'HD' : 'Standard'}) with taken timestamps, included in exports`
                          : 'Auto-saved locally in IndexedDB with taken timestamps, included in exports'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setViewMode('photos');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 hover:underline whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Manage Photo Vault
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {indexedPhotos.map((entry) => (
                      <button
                        key={entry.photo.id}
                        type="button"
                        onClick={() =>
                          setLightboxState({
                            kind: 'current',
                            itemNumber: entry.itemNumber,
                            itemText: entry.itemText,
                            photoId: entry.photo.id,
                          })
                        }
                        className="group text-left border border-slate-200 rounded-lg overflow-hidden bg-slate-50 hover:border-slate-300 transition-colors"
                      >
                        <div className="aspect-[4/3] bg-slate-200 overflow-hidden">
                          <img
                            src={entry.photo.dataUrl}
                            alt={
                              entry.photo.caption ||
                              `Photo #${entry.photoIndex}`
                            }
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                        </div>
                        <div className="p-2 bg-white">
                          <div className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
                            Photo #{entry.photoIndex} · Item #{entry.itemNumber}
                          </div>
                          <div className="text-[10.5px] font-mono text-slate-500 tabular-nums truncate mt-0.5">
                            Taken: {formatTakenTimestamp(entry.photo.capturedAt)}
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {entry.photo.caption || 'Click to add caption'}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Sign-Off & Electronic Signatures Section */}
              <section
                id="section-signoff"
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Sign-Off &amp; Verification
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Quality Assurance Department ·{' '}
                      <span className="font-semibold text-slate-700">
                        {REPORT_CREATED_BY_LINE}
                      </span>{' '}
                      · Basis Form #: {report.meta.documentationNo} (Rev.{' '}
                      {report.meta.revisionNo}) ·{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        Report No.: {currentReportNo}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
                  <div className="lg:col-span-2">
                    <SignaturePad
                      title="Performed By"
                      roleSubtitle="Food Safety Compliance Officer"
                      value={report.signOffs.performedBy}
                      readOnly={isReadOnlyViewer}
                      onChange={(next) =>
                        mutateReport(
                          (prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            signOffs: { ...prev.signOffs, performedBy: next },
                          }),
                          { signOffKey: 'performedBy' }
                        )
                      }
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <SignaturePad
                      title="Acknowledged By"
                      roleSubtitle="Restaurant / Shift Manager"
                      value={report.signOffs.acknowledgedBy}
                      readOnly={isReadOnlyViewer}
                      onChange={(next) =>
                        mutateReport(
                          (prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            signOffs: { ...prev.signOffs, acknowledgedBy: next },
                          }),
                          { signOffKey: 'acknowledgedBy' }
                        )
                      }
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <SignaturePad
                      title="Noted By"
                      roleSubtitle="Area Manager"
                      value={report.signOffs.notedBy}
                      readOnly={isReadOnlyViewer}
                      onChange={(next) =>
                        mutateReport(
                          (prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            signOffs: { ...prev.signOffs, notedBy: next },
                          }),
                          { signOffKey: 'notedBy' }
                        )
                      }
                    />
                  </div>
                  <div className="lg:col-span-3">
                    <SignaturePad
                      title="Reviewed By"
                      roleSubtitle="Learning and Development Manager"
                      value={report.signOffs.reviewedBy}
                      readOnly={isReadOnlyViewer}
                      onChange={(next) =>
                        mutateReport(
                          (prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            signOffs: { ...prev.signOffs, reviewedBy: next },
                          }),
                          { signOffKey: 'reviewedBy' }
                        )
                      }
                    />
                  </div>
                  <div className="md:col-span-2 lg:col-span-3">
                    <SignaturePad
                      title="Approved By"
                      roleSubtitle="Quality Assurance Specialist / FSCO"
                      value={report.signOffs.approvedBy}
                      readOnly={isReadOnlyViewer}
                      onChange={(next) =>
                        mutateReport(
                          (prev) => ({
                            ...prev,
                            updatedAt: new Date().toISOString(),
                            signOffs: { ...prev.signOffs, approvedBy: next },
                          }),
                          { signOffKey: 'approvedBy' }
                        )
                      }
                    />
                  </div>
                </div>
              </section>

              {/* Final Report CTA Strip */}
              <section className="bg-slate-900 text-white rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold">
                    Save Online, Review Summary, or Export PDF / Excel
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 tabular-nums">
                    {metrics.answered} of {TOTAL_ITEMS_COUNT} items completed ·{' '}
                    {metrics.no} deviations logged · {metrics.totalPhotos} photo
                    proofs attached
                    {metrics.missingNoDetails > 0
                      ? ` · ${metrics.missingNoDetails} "No" ${metrics.missingNoDetails === 1 ? 'item needs' : 'items need'} deviation/action notes`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleSaveCurrentReport}
                    disabled={isSavingOnline}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isSavingOnline ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    {user ? 'Save Online' : 'Save Report'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('report');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <FileCheck2 className="w-4 h-4" />
                    Preview Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsDriveModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <HardDrive className="w-4 h-4 text-emerald-300" />
                    Google Drive Sync
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsQrModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <QrCode className="w-4 h-4 text-emerald-400" />
                    Public QR &amp; Graphs
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailReportTarget(report)}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-white bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Mail className="w-4 h-4" />
                    Email Report
                  </button>
                  <button
                    type="button"
                    onClick={handleExportDocx}
                    disabled={isExportingDocx}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-blue-950 bg-blue-100 hover:bg-blue-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isExportingDocx ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                    {isExportingDocx ? 'Saving DOCX…' : 'Save as DOCX'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={isExportingExcel}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-emerald-950 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isExportingExcel ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="w-4 h-4" />
                    )}
                    Export Excel
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={isExporting}
                    className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-semibold text-white bg-red-700 hover:bg-red-600 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {isExporting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    Export PDF
                  </button>
                </div>
              </section>

              {/* Form Footer with automatic Report No., IQAF-005 Basis, & Confidentiality Notice */}
              <footer className="pt-2.5 border-t border-slate-200 space-y-1 text-[11px] text-slate-500">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="font-mono font-semibold text-slate-700 tabular-nums">
                    Report No.: {currentReportNo}
                  </span>
                  <span className="font-semibold text-slate-700">
                    {REPORT_CREATED_BY_LINE}
                  </span>
                  <span>{IQAF_BASIS_STATEMENT}</span>
                </div>
                <p className="text-[10.5px] italic text-slate-400">
                  {REPORT_CONFIDENTIALITY_NOTICE}
                </p>
              </footer>
            </div>
          )}
        </main>
      </div>

      {/* Photo Lightbox Modal */}
      {lightboxState && activeLightboxInfo && (
        <PhotoLightbox
          photo={activeLightboxInfo.photo}
          itemNumber={activeLightboxInfo.itemNumber}
          itemText={activeLightboxInfo.itemText}
          readOnlyCaption={activeLightboxInfo.readOnlyCaption}
          onUpdateCaption={
            activeLightboxInfo.readOnlyCaption
              ? undefined
              : (caption) =>
                  updatePhotoCaption(
                    activeLightboxInfo.itemNumber,
                    activeLightboxInfo.photo.id,
                    caption
                  )
          }
          onDelete={() => {
            if (lightboxState.kind === 'stored') {
              void deleteStoredPhotoRecord(lightboxState.record);
            } else {
              void removePhotoFromItemAndStorage(
                activeLightboxInfo.itemNumber,
                activeLightboxInfo.photo.id
              );
            }
          }}
          onClose={() => setLightboxState(null)}
        />
      )}

      {/* Live Camera Capture Modal */}
      {cameraTarget && (
        <CameraCaptureModal
          itemNumber={cameraTarget.itemNumber}
          itemText={cameraTarget.itemText}
          hdUploadsEnabled={hdUploadsEnabled}
          onToggleHdUploads={handleToggleHdUploads}
          onCaptureComplete={(photo) =>
            attachPhotosToItem(cameraTarget.itemNumber, [photo])
          }
          onClose={() => setCameraTarget(null)}
        />
      )}

      {/* Email Compliance Report Modal */}
      {emailReportTarget && (
        <EmailReportModal
          report={emailReportTarget}
          onClose={() => setEmailReportTarget(null)}
          onSentSuccess={(count) =>
            showToast(
              `Compliance report emailed to ${count} ${count === 1 ? 'recipient' : 'recipients'}`
            )
          }
        />
      )}

      {/* Google Drive Archive & Auto-Upload Manager Modal */}
      <GoogleDriveModal
        isOpen={isDriveModalOpen}
        onClose={() => setIsDriveModalOpen(false)}
        report={withResolvedSequence(report)}
        pdfOptions={exportOptions}
        autoUploadEnabled={driveAutoUploadEnabled}
        onToggleAutoUpload={handleToggleDriveAutoUpload}
        recentAutoUploadNote={recentDriveUploadNote}
      />

      {/* Public Read-Only Online Report & Graphs QR Code Modal */}
      {isQrModalOpen && (
        <PublicQrCodeModal
          report={report}
          isSyncingOnline={isSavingOnline || isAutoSaving}
          onSyncOnlineNow={handleSaveCurrentReport}
          onOpenPublicViewHere={() => setIsPublicViewOpen(true)}
          onClose={() => setIsQrModalOpen(false)}
        />
      )}

      {/* Share Report & Collaboration Modal */}
      {user &&
        shareModalReportId &&
        (() => {
          const found = cloudReports.find((r) => r.id === shareModalReportId);
          const summary: CloudReportSummary | null =
            found
              ? {
                  ...found,
                  reportSequence:
                    found.reportSequence ?? resolvedSequenceMap.get(found.id),
                }
              : shareModalReportId === report.id
              ? {
                  id: report.id,
                  ownerId: user.uid,
                  ownerName: resolveCurrentAccountActorName(
                    activeAccount,
                    user
                  ),
                  accessRole: 'owner',
                  documentationNo: report.meta.documentationNo,
                  revisionNo: report.meta.revisionNo,
                  dateOfInspection: report.meta.dateOfInspection,
                  storeLocation: report.meta.storeLocation,
                  reportSequence: effectiveReportSequence,
                  timeOfInspection: report.meta.timeOfInspection,
                  timeOfInspectionEnded: report.meta.timeOfInspectionEnded ?? '',
                  inspectedBy: report.meta.inspectedBy,
                  stats: {
                    answered: metrics.answered,
                    yes: metrics.yes,
                    no: metrics.no,
                    na: metrics.na,
                    photoCount: metrics.totalPhotos,
                  },
                  photoIds: indexedPhotos.map((p) => p.photo.id),
                  sharedWithEmails: activeCollaboration?.sharedWithEmails ?? [],
                  editorEmails: activeCollaboration?.editorEmails ?? [],
                  activeShareLinkId:
                    activeCollaboration?.activeShareLinkId ?? null,
                  activeShareRole:
                    activeCollaboration?.activeShareRole ?? 'none',
                  syncVersion: activeCollaboration?.syncVersion ?? 1,
                  lastEditedByUid: effectiveUid,
                  lastEditedByName: resolveCurrentAccountActorName(
                    activeAccount,
                    user
                  ),
                  createdAtIso: report.updatedAt,
                  updatedAtIso: report.updatedAt,
                }
              : null;
          if (!summary) return null;
          return (
            <ShareReportModal
              user={user}
              reportSummary={summary}
              onClose={() => setShareModalReportId(null)}
              onUpdated={(msg) => showToast(msg)}
            />
          );
        })()}

      {/* Photo Upload Failure Diagnostic Overlay */}
      <PhotoUploadDiagnosticOverlay
        diagnostics={uploadDiagnostics}
        isOpen={diagnosticsOverlayOpen}
        onToggleOpen={setDiagnosticsOverlayOpen}
        onRetryPhoto={(itemNumber, photoId) =>
          retryPhotoUpload(itemNumber, photoId)
        }
        onRetryAll={retryAllFailedPhotos}
        onDismissEntry={(photoId) =>
          setUploadDiagnostics((prev) => {
            const next = prev.filter((d) => d.photoId !== photoId);
            if (next.length === 0) setDiagnosticsOverlayOpen(false);
            return next;
          })
        }
        onClearAll={() => {
          setUploadDiagnostics([]);
          setDiagnosticsOverlayOpen(false);
        }}
      />

      {/* Checklist Version History Modal */}
      <ChecklistHistoryModal
        isOpen={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        currentReport={report}
        entries={historyEntries}
        isLoading={loadingHistory}
        isReadOnly={isReadOnlyViewer}
        onCreateCheckpointNow={handleCreateManualHistoryCheckpoint}
        onRestoreVersion={handleRestoreHistoryEntry}
      />

      {/* Security PIN Confirmation Modal for Any Checklist or Photo Deletion */}
      <PinConfirmationModal
        request={pinConfirmRequest}
        activeAccount={activeAccount}
        onCancel={() => setPinConfirmRequest(null)}
      />

      {/* Persistent offline & transient feedback toasts */}
      {bottomRightToastStack}
    </div>
  );
}
