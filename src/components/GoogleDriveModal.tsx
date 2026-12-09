import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatDisplayDate,
  formatReportNo,
} from '../data/checklistData';
import {
  clearGoogleDriveAccessToken,
  connectGoogleDrive,
  getGoogleDriveAccessToken,
  getGoogleDriveAccountEmail,
  subscribeGoogleDriveAuth,
} from '../firebase';
import type { InspectionReport, PdfExportOptions } from '../types/inspection';
import {
  DRIVE_ROOT_FOLDER_NAME,
  type DriveFileEntry,
  type ReportDriveSnapshot,
  deleteDriveFile,
  getBranchFolderName,
  getReportDriveSnapshot,
  getReportFolderName,
  syncCompleteReportAndPhotosToDrive,
} from '../utils/googleDriveSync';
import { collectIndexedPhotos } from '../utils/pdfExporter';

interface GoogleDriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: InspectionReport;
  pdfOptions: PdfExportOptions;
  autoUploadEnabled: boolean;
  onToggleAutoUpload: (enabled: boolean) => void;
  recentAutoUploadNote?: string | null;
}

function formatBytes(sizeStr?: string): string {
  if (!sizeStr) return '';
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GoogleDriveModal: React.FC<GoogleDriveModalProps> = ({
  isOpen,
  onClose,
  report,
  pdfOptions,
  autoUploadEnabled,
  onToggleAutoUpload,
  recentAutoUploadNote,
}) => {
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getGoogleDriveAccessToken()
  );
  const [accountEmail, setAccountEmail] = useState<string | null>(() =>
    getGoogleDriveAccountEmail()
  );
  const [connecting, setConnecting] = useState(false);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [snapshot, setSnapshot] = useState<ReportDriveSnapshot | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    text: string;
    current: number;
    total: number;
  } | null>(null);

  const [includeFormats, setIncludeFormats] = useState({
    pdf: true,
    docx: true,
    xlsx: true,
  });

  // Confirmation modal state for destructive operations (overwrite / delete)
  const [pendingDeleteFile, setPendingDeleteFile] =
    useState<DriveFileEntry | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [pendingOverwriteSync, setPendingOverwriteSync] = useState(false);

  useEffect(() => {
    setAccessToken(getGoogleDriveAccessToken());
    setAccountEmail(getGoogleDriveAccountEmail());
    return subscribeGoogleDriveAuth((token, email) => {
      setAccessToken(token);
      setAccountEmail(email);
    });
  }, []);

  const loadSnapshot = useCallback(
    async (tokenToUse: string) => {
      setLoadingSnapshot(true);
      setErrorMsg(null);
      try {
        const snap = await getReportDriveSnapshot(report, tokenToUse);
        setSnapshot(snap);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to load Google Drive folders.';
        setErrorMsg(message);
        if (
          message.toLowerCase().includes('expired') ||
          message.toLowerCase().includes('401')
        ) {
          clearGoogleDriveAccessToken();
        }
      } finally {
        setLoadingSnapshot(false);
      }
    },
    [report]
  );

  useEffect(() => {
    if (isOpen && accessToken) {
      void loadSnapshot(accessToken);
    }
  }, [isOpen, accessToken, loadSnapshot]);

  if (!isOpen) return null;

  const reportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    report.meta.reportSequence
  );
  const branchFolderName = getBranchFolderName(report);
  const reportFolderName = getReportFolderName(report);
  const indexedPhotos = collectIndexedPhotos(report);

  const handleConnectDrive = async (forceAccountSelect = false) => {
    setConnecting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { accessToken: token, email } =
        await connectGoogleDrive(forceAccountSelect);
      setAccessToken(token);
      setAccountEmail(email);
      setSuccessMsg(
        `Connected to Google Drive${email ? ` (${email})` : ''}. Downloaded reports and uploaded photos will be organized automatically.`
      );
      await loadSnapshot(token);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to connect Google Drive. Please try again.'
      );
    } finally {
      setConnecting(false);
    }
  };

  const executeFullSync = async (overwriteExisting: boolean) => {
    setPendingOverwriteSync(false);
    setSyncing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      let token = accessToken;
      if (!token) {
        const connected = await connectGoogleDrive(false);
        token = connected.accessToken;
        setAccessToken(token);
        setAccountEmail(connected.email);
      }

      const result = await syncCompleteReportAndPhotosToDrive({
        report,
        pdfOptions,
        accessToken: token,
        includeFormats,
        overwriteExisting,
        onProgress: (text, current, total) => {
          setSyncProgress({ text, current, total });
        },
      });

      await loadSnapshot(token);
      setSuccessMsg(
        `Uploaded ${result.uploadedReports.length} report file(s) and ${result.uploadedPhotos.length} photo proof(s) into "${DRIVE_ROOT_FOLDER_NAME} / ${result.folders.branchName} / ${result.folders.reportFolderName}".`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Google Drive upload failed. Please try again.'
      );
    } finally {
      setSyncing(false);
      setSyncProgress(null);
    }
  };

  const handleSyncButtonClick = () => {
    const hasExistingFiles =
      (snapshot?.reportFiles.length ?? 0) > 0 ||
      (snapshot?.photoFiles.length ?? 0) > 0;
    if (hasExistingFiles) {
      setPendingOverwriteSync(true);
    } else {
      void executeFullSync(true);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!pendingDeleteFile || !accessToken) return;
    const target = pendingDeleteFile;
    setDeletingFileId(target.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deleteDriveFile(target.id, accessToken);
      setPendingDeleteFile(null);
      setSuccessMsg(`Deleted "${target.name}" from Google Drive.`);
      await loadSnapshot(accessToken);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to delete file from Google Drive.'
      );
    } finally {
      setDeletingFileId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-4 backdrop-blur-xs">
      <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight sm:text-lg">
                Google Drive Archive & Organized Auto-Sync
              </h2>
              <p className="text-xs text-slate-300">
                Automatically organizes downloaded reports (PDF, Word, Excel) and uploaded checklist photos in Google Drive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white transition"
            aria-label="Close Google Drive Manager"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Google Account Connection & Auto-Upload Toggle Banner */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full ${
                      accessToken ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span className="text-sm font-bold text-slate-900">
                    {accessToken
                      ? `Google Drive Connected${accountEmail ? ` (${accountEmail})` : ''}`
                      : 'Google Drive Not Connected Yet'}
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  {accessToken
                    ? 'Every downloaded PDF/Word/Excel report and every uploaded checklist photo is automatically saved into its organized branch & report folder.'
                    : 'Sign in with your Google Account to enable automatic Google Drive backup and folder organization.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!accessToken ? (
                  <button
                    type="button"
                    onClick={() => void handleConnectDrive(false)}
                    disabled={connecting}
                    className="inline-flex items-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      />
                    </svg>
                    {connecting ? 'Connecting...' : 'Sign in with Google'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void loadSnapshot(accessToken)}
                      disabled={loadingSnapshot || syncing}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          loadingSnapshot ? 'animate-spin' : ''
                        }`}
                      />
                      Refresh Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConnectDrive(true)}
                      disabled={connecting || syncing}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                    >
                      Switch Google Account
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Automatic Upload Toggle */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoUploadEnabled}
                  onChange={(e) => onToggleAutoUpload(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-xs font-semibold text-slate-800">
                  Auto-upload downloaded reports (PDF / Word / Excel) & newly attached photos to Google Drive
                </span>
              </label>
              {recentAutoUploadNote && (
                <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
                  {recentAutoUploadNote}
                </span>
              )}
            </div>
          </div>

          {/* Alerts */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
              <div className="flex-1">{errorMsg}</div>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              <div className="flex-1">{successMsg}</div>
            </div>
          )}

          {/* Organized Google Drive Folder Hierarchy Diagram */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <FolderTree className="h-4 w-4 text-amber-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Organized Google Drive Folder Structure
                </h3>
              </div>
              {snapshot?.folders.reportFolder.webViewLink && (
                <a
                  href={snapshot.folders.reportFolder.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Report Folder in Google Drive
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 font-mono text-xs text-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="font-bold">{DRIVE_ROOT_FOLDER_NAME}</span>
                </div>
                {snapshot?.folders.rootFolder.webViewLink && (
                  <a
                    href={snapshot.folders.rootFolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-sans text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    Root Folder <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>

              <div className="pl-5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">└──</span>
                  <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="font-semibold text-slate-900">
                    {branchFolderName}
                  </span>
                  <span className="font-sans text-[11px] text-slate-500">
                    (Store Branch Folder)
                  </span>
                </div>
                {snapshot?.folders.branchFolder.webViewLink && (
                  <a
                    href={snapshot.folders.branchFolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-sans text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    Branch Folder <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>

              <div className="pl-11 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">└──</span>
                  <Folder className="h-4 w-4 text-amber-600 shrink-0" />
                  <span className="font-bold text-emerald-900">
                    {reportFolderName}
                  </span>
                </div>
                {snapshot?.folders.reportFolder.webViewLink && (
                  <a
                    href={snapshot.folders.reportFolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-sans text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    Open <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>

              <div className="pl-17 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">├──</span>
                  <Folder className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                  <span>Downloaded Reports (PDF, Word, Excel)</span>
                </div>
                {snapshot?.folders.reportsSubfolder.webViewLink && (
                  <a
                    href={snapshot.folders.reportsSubfolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-sans text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    Reports ({snapshot.reportFiles.length}){' '}
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>

              <div className="pl-17 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">└──</span>
                  <Folder className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  <span>
                    Uploaded Evidence Photos / Section A–Q Subfolders
                  </span>
                </div>
                {snapshot?.folders.photosSubfolder.webViewLink && (
                  <a
                    href={snapshot.folders.photosSubfolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-sans text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    Photos ({snapshot.photoFiles.length}){' '}
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* One-Click Full Report & Photos Upload Section */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  Upload Current Report ({reportNo}) & All Evidence Photos ({indexedPhotos.length}) to Google Drive
                </h3>
                <p className="text-xs text-slate-600">
                  Generates and uploads the selected report formats along with all {indexedPhotos.length} attached photo proof(s) organized by Section A–Q.
                </p>
                <div className="flex flex-wrap items-center gap-4 pt-1.5">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeFormats.pdf}
                      onChange={(e) =>
                        setIncludeFormats((prev) => ({
                          ...prev,
                          pdf: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                    />
                    PDF Report (.pdf)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeFormats.docx}
                      onChange={(e) =>
                        setIncludeFormats((prev) => ({
                          ...prev,
                          docx: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                    />
                    Word Document (.docx)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeFormats.xlsx}
                      onChange={(e) =>
                        setIncludeFormats((prev) => ({
                          ...prev,
                          xlsx: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                    />
                    Excel Workbook (.xlsx)
                  </label>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSyncButtonClick}
                disabled={
                  syncing ||
                  (!includeFormats.pdf &&
                    !includeFormats.docx &&
                    !includeFormats.xlsx &&
                    indexedPhotos.length === 0)
                }
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-800 disabled:opacity-60 shrink-0 cursor-pointer"
              >
                {syncing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Uploading to Drive...
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-4 w-4" />
                    Sync Report & {indexedPhotos.length}{' '}
                    {indexedPhotos.length === 1 ? 'Photo' : 'Photos'} Now
                  </>
                )}
              </button>
            </div>

            {syncing && syncProgress && (
              <div className="mt-3 space-y-1.5 border-t border-emerald-200 pt-3">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                  <span>{syncProgress.text}</span>
                  <span>
                    {syncProgress.current} / {syncProgress.total}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-200">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-200"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (syncProgress.current /
                            Math.max(1, syncProgress.total)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Files Currently Stored in Google Drive for this Report */}
          {accessToken && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Downloaded / Exported Report Files */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-blue-600" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Drive Reports Folder ({snapshot?.reportFiles.length ?? 0})
                    </h4>
                  </div>
                  {snapshot?.folders.reportsSubfolder.webViewLink && (
                    <a
                      href={snapshot.folders.reportsSubfolder.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                    >
                      Open Folder <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {loadingSnapshot ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-500 gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading Drive report files...
                  </div>
                ) : !snapshot || snapshot.reportFiles.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No report documents uploaded for {reportNo} yet. Download a PDF/Word/Excel report or click &ldquo;Sync Report &amp; Photos Now&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {snapshot.reportFiles.map((file) => {
                      const isExcel =
                        file.name.endsWith('.xlsx') ||
                        file.mimeType.includes('spreadsheet');
                      return (
                        <li
                          key={file.id}
                          className="flex items-center justify-between gap-2 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {isExcel ? (
                              <FileSpreadsheet className="h-4 w-4 text-emerald-600 shrink-0" />
                            ) : (
                              <FileText className="h-4 w-4 text-blue-600 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p
                                className="truncate font-semibold text-slate-800"
                                title={file.name}
                              >
                                {file.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {[
                                  formatBytes(file.size),
                                  file.modifiedTime
                                    ? formatDisplayDate(
                                        file.modifiedTime.slice(0, 10)
                                      )
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {file.webViewLink && (
                              <a
                                href={file.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 inline-flex items-center gap-1"
                              >
                                View <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => setPendingDeleteFile(file)}
                              className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              title="Delete from Google Drive"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Uploaded Evidence Photos */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="h-4 w-4 text-emerald-600" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Drive Evidence Photos ({snapshot?.photoFiles.length ?? 0})
                    </h4>
                  </div>
                  {snapshot?.folders.photosSubfolder.webViewLink && (
                    <a
                      href={snapshot.folders.photosSubfolder.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                    >
                      Open Folder <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {loadingSnapshot ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-500 gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading Drive photo proofs...
                  </div>
                ) : !snapshot || snapshot.photoFiles.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No photo proofs uploaded to Google Drive for {reportNo} yet. Attach photos to any checklist item or click &ldquo;Sync Report &amp; Photos Now&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {snapshot.photoFiles.map((file) => (
                      <li
                        key={file.id}
                        className="flex items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ImageIcon className="h-4 w-4 text-emerald-600 shrink-0" />
                          <div className="min-w-0">
                            <p
                              className="truncate font-semibold text-slate-800"
                              title={file.name}
                            >
                              {file.name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {[
                                file.appProperties?.sectionCode
                                  ? `Section ${file.appProperties.sectionCode}`
                                  : '',
                                file.appProperties?.itemNumber
                                  ? `Item #${file.appProperties.itemNumber}`
                                  : '',
                                formatBytes(file.size),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 inline-flex items-center gap-1"
                            >
                              View <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setPendingDeleteFile(file)}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            title="Delete from Google Drive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-xs text-slate-500">
            Target Path: <strong className="text-slate-700">{DRIVE_ROOT_FOLDER_NAME} / {branchFolderName} / {reportFolderName}</strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Done
          </button>
        </div>

        {/* Destructive Operation Confirmation Modal: Overwrite Existing Drive Files */}
        {pendingOverwriteSync && (
          <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Update Existing Files in Google Drive?
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    This report folder already has{' '}
                    <strong>{snapshot?.reportFiles.length ?? 0}</strong> report
                    document(s) and{' '}
                    <strong>{snapshot?.photoFiles.length ?? 0}</strong> photo
                    file(s) in Google Drive. Confirming will overwrite matching
                    filenames in{' '}
                    <strong>
                      {branchFolderName} / {reportFolderName}
                    </strong>{' '}
                    with the latest version.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingOverwriteSync(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void executeFullSync(true)}
                  className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  Confirm &amp; Update Google Drive
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Destructive Operation Confirmation Modal: Delete Drive File */}
        {pendingDeleteFile && (
          <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-700">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Delete File from Google Drive?
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Are you sure you want to permanently delete{' '}
                    <strong className="break-all text-slate-900">
                      {pendingDeleteFile.name}
                    </strong>{' '}
                    from Google Drive?
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDeleteFile(null)}
                  disabled={Boolean(deletingFileId)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteFile()}
                  disabled={Boolean(deletingFileId)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                >
                  {deletingFileId ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    'Confirm Delete'
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
