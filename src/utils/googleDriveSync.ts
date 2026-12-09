import {
  CHECKLIST_SECTIONS,
  formatDisplayDate,
  formatReportNo,
} from '../data/checklistData';
import type {
  InspectionReport,
  PdfExportOptions,
  PhotoProof,
} from '../types/inspection';
import { exportInspectionToDocx } from './docxExporter';
import { exportInspectionToExcel } from './excelExporter';
import { buildInspectionPdfBlob, collectIndexedPhotos } from './pdfExporter';

export const DRIVE_ROOT_FOLDER_NAME =
  'Jiang Nan Store Inspection Reports (IQAF-005)';
export const DRIVE_AUTO_SYNC_STORAGE_KEY = 'iqaf005_gdrive_auto_sync_v1';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  webContentLink?: string;
  size?: string;
  modifiedTime?: string;
  description?: string;
  appProperties?: Record<string, string>;
}

export interface ReportDriveFolders {
  rootFolder: DriveFileEntry;
  branchFolder: DriveFileEntry;
  reportFolder: DriveFileEntry;
  reportsSubfolder: DriveFileEntry;
  photosSubfolder: DriveFileEntry;
  branchName: string;
  reportFolderName: string;
}

export interface ReportDriveSnapshot {
  folders: ReportDriveFolders;
  reportFiles: DriveFileEntry[];
  photoFiles: DriveFileEntry[];
}

export function getDriveAutoSyncSetting(): boolean {
  try {
    const raw = localStorage.getItem(DRIVE_AUTO_SYNC_STORAGE_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function setDriveAutoSyncSetting(enabled: boolean): void {
  try {
    localStorage.setItem(
      DRIVE_AUTO_SYNC_STORAGE_KEY,
      enabled ? 'true' : 'false'
    );
  } catch {
    // Ignore storage errors
  }
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeFolderSegment(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || fallback;
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function getBranchFolderName(report: InspectionReport): string {
  const branch = report.meta.storeLocation?.trim() || 'UNSPECIFIED BRANCH';
  return sanitizeFolderSegment(branch.toUpperCase(), 'UNSPECIFIED BRANCH');
}

export function getReportFolderName(report: InspectionReport): string {
  const reportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    report.meta.reportSequence
  );
  const dateDisplay =
    formatDisplayDate(report.meta.dateOfInspection) ||
    report.meta.dateOfInspection ||
    'No Date';
  return sanitizeFolderSegment(
    `${reportNo} (${dateDisplay})`,
    reportNo || 'Inspection Report'
  );
}

export function getMergedReportsFolderName(): string {
  return 'Consolidated & Merged Reports';
}

export function buildOrganizedPhotoFileName(params: {
  report: InspectionReport;
  itemNumber: number;
  sectionCode?: string;
  sectionTitle?: string;
  photo: PhotoProof;
  photoIndex?: number;
}): string {
  const { report, itemNumber, photo, photoIndex } = params;
  const section = CHECKLIST_SECTIONS.find((sec) =>
    sec.items.some((it) => it.number === itemNumber)
  );
  const secCode = params.sectionCode || section?.code || 'SEC';
  const secTitle = sanitizeFileSegment(
    params.sectionTitle || section?.title || 'Checklist',
    'Checklist'
  );
  const reportNo = sanitizeFileSegment(
    formatReportNo(
      report.meta.storeLocation,
      report.meta.dateOfInspection,
      report.meta.reportSequence
    ),
    'REPORT'
  );
  const itemPart = `Item-${String(itemNumber).padStart(2, '0')}`;
  const indexPart =
    typeof photoIndex === 'number'
      ? `_Photo-${String(photoIndex).padStart(2, '0')}`
      : '';
  const shortId = sanitizeFileSegment(photo.id.slice(-8), 'img');
  const isPng = photo.dataUrl.startsWith('data:image/png');
  const ext = isPng ? 'png' : 'jpg';
  return `${reportNo}_${itemPart}_Sec-${secCode}-${secTitle}${indexPart}_${shortId}.${ext}`;
}

async function driveFetchJson<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const errJson = (await res.json()) as {
        error?: { message?: string; status?: string };
      };
      if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // keep status text
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Google Drive authorization expired or insufficient permissions (${detail}). Please click "Connect Google Drive" to re-authenticate.`
      );
    }
    throw new Error(`Google Drive API error: ${detail}`);
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  return (await res.json()) as T;
}

export async function findDriveFolder(
  name: string,
  parentId: string | null,
  accessToken: string
): Promise<DriveFileEntry | null> {
  const escapedName = escapeDriveQueryValue(name);
  const parentClause = parentId
    ? `'${escapeDriveQueryValue(parentId)}' in parents`
    : `'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '${escapedName}' and ${parentClause}`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,mimeType,webViewLink,modifiedTime)&pageSize=5`;

  const data = await driveFetchJson<{ files?: DriveFileEntry[] }>(
    url,
    accessToken
  );
  return data.files?.[0] ?? null;
}

export async function createDriveFolder(
  name: string,
  parentId: string | null,
  description: string,
  accessToken: string
): Promise<DriveFileEntry> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
    description,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const url =
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink,modifiedTime';
  return driveFetchJson<DriveFileEntry>(url, accessToken, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });
}

// Cache folder creation promises in memory to prevent duplicate folders during concurrent photo uploads
const folderEnsureCache = new Map<string, Promise<DriveFileEntry>>();

export async function findOrCreateDriveFolder(
  name: string,
  parentId: string | null,
  description: string,
  accessToken: string
): Promise<DriveFileEntry> {
  const cacheKey = `${parentId || 'root'}::${name}`;
  const inFlight = folderEnsureCache.get(cacheKey);
  if (inFlight) {
    try {
      return await inFlight;
    } catch {
      folderEnsureCache.delete(cacheKey);
    }
  }

  const promise = (async () => {
    const existing = await findDriveFolder(name, parentId, accessToken);
    if (existing) return existing;
    return createDriveFolder(name, parentId, description, accessToken);
  })();

  folderEnsureCache.set(cacheKey, promise);
  try {
    return await promise;
  } catch (err) {
    folderEnsureCache.delete(cacheKey);
    throw err;
  }
}

export async function ensureReportDriveFolders(
  report: InspectionReport,
  accessToken: string
): Promise<ReportDriveFolders> {
  const branchName = getBranchFolderName(report);
  const reportFolderName = getReportFolderName(report);
  const reportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    report.meta.reportSequence
  );

  const rootFolder = await findOrCreateDriveFolder(
    DRIVE_ROOT_FOLDER_NAME,
    null,
    'Root archive for Jiang Nan Store Inspection Checklist (IQAF-005) reports and evidence photos.',
    accessToken
  );

  const branchFolder = await findOrCreateDriveFolder(
    branchName,
    rootFolder.id,
    `Store Inspection Reports and Evidence Photos for branch: ${branchName}`,
    accessToken
  );

  const reportFolder = await findOrCreateDriveFolder(
    reportFolderName,
    branchFolder.id,
    `Inspection Report ${reportNo} — Inspected by ${report.meta.inspectedBy || 'N/A'}`,
    accessToken
  );

  const [reportsSubfolder, photosSubfolder] = await Promise.all([
    findOrCreateDriveFolder(
      'Downloaded Reports (PDF, Word, Excel)',
      reportFolder.id,
      `Exported PDF, Word (.docx), and Excel (.xlsx) files for ${reportNo}`,
      accessToken
    ),
    findOrCreateDriveFolder(
      'Uploaded Evidence Photos',
      reportFolder.id,
      `Checklist item evidence photos uploaded for ${reportNo}`,
      accessToken
    ),
  ]);

  return {
    rootFolder,
    branchFolder,
    reportFolder,
    reportsSubfolder,
    photosSubfolder,
    branchName,
    reportFolderName,
  };
}

export async function listDriveFolderFiles(
  folderId: string,
  accessToken: string
): Promise<DriveFileEntry[]> {
  const q = `'${escapeDriveQueryValue(
    folderId
  )}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,mimeType,webViewLink,webContentLink,size,modifiedTime,description,appProperties)&orderBy=name&pageSize=200`;

  const data = await driveFetchJson<{ files?: DriveFileEntry[] }>(
    url,
    accessToken
  );
  return data.files ?? [];
}

export async function findFileInDriveFolder(
  fileName: string,
  folderId: string,
  accessToken: string
): Promise<DriveFileEntry | null> {
  const q = `'${escapeDriveQueryValue(
    folderId
  )}' in parents and trashed = false and name = '${escapeDriveQueryValue(
    fileName
  )}'`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,mimeType,webViewLink,webContentLink,size,modifiedTime,description,appProperties)&pageSize=5`;

  const data = await driveFetchJson<{ files?: DriveFileEntry[] }>(
    url,
    accessToken
  );
  return data.files?.[0] ?? null;
}

export async function uploadBlobToDriveFolder(params: {
  blob: Blob;
  fileName: string;
  mimeType: string;
  folderId: string;
  description?: string;
  appProperties?: Record<string, string>;
  existingFileId?: string | null;
  accessToken: string;
}): Promise<DriveFileEntry> {
  const {
    blob,
    fileName,
    mimeType,
    folderId,
    description,
    appProperties,
    existingFileId,
    accessToken,
  } = params;

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType,
  };
  if (description) {
    metadata.description = description;
  }
  if (appProperties) {
    metadata.appProperties = appProperties;
  }
  if (!existingFileId) {
    metadata.parents = [folderId];
  }

  const boundary = `iqaf005_drive_boundary_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  const metaHeader =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const footer = `\r\n--${boundary}--`;

  const multipartBody = new Blob([metaHeader, blob, footer], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const baseUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}`
    : 'https://www.googleapis.com/upload/drive/v3/files';

  const url = `${baseUrl}?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,modifiedTime,description,appProperties`;

  return driveFetchJson<DriveFileEntry>(url, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });
}

export function dataUrlToBlob(dataUrl: string): {
  blob: Blob;
  mimeType: string;
} {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid image data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    blob: new Blob([bytes], { type: mimeType }),
    mimeType,
  };
}

/**
 * Uploads a downloaded/exported report file (PDF, DOCX, or XLSX) into the
 * report's organized "Downloaded Reports (PDF, Word, Excel)" folder in Google Drive.
 */
export async function uploadDownloadedReportToDrive(params: {
  report: InspectionReport;
  blob: Blob;
  fileName: string;
  mimeType: string;
  accessToken: string;
  overwriteExisting?: boolean;
}): Promise<{
  file: DriveFileEntry;
  folders: ReportDriveFolders;
}> {
  const { report, blob, fileName, mimeType, accessToken, overwriteExisting } =
    params;
  const folders = await ensureReportDriveFolders(report, accessToken);
  const reportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    report.meta.reportSequence
  );

  let existingFileId: string | null = null;
  if (overwriteExisting) {
    const existing = await findFileInDriveFolder(
      fileName,
      folders.reportsSubfolder.id,
      accessToken
    );
    existingFileId = existing?.id ?? null;
  }

  const file = await uploadBlobToDriveFolder({
    blob,
    fileName,
    mimeType,
    folderId: folders.reportsSubfolder.id,
    description: `IQAF-005 Store Inspection Report (${reportNo}) — Branch: ${
      report.meta.storeLocation || 'N/A'
    } — Date: ${report.meta.dateOfInspection || 'N/A'}`,
    appProperties: {
      reportId: report.id,
      reportNo,
      branch: report.meta.storeLocation || '',
      fileCategory: 'report_document',
    },
    existingFileId,
    accessToken,
  });

  return { file, folders };
}

/**
 * Uploads a consolidated/merged PDF report into the root "Consolidated & Merged Reports" folder.
 */
export async function uploadMergedReportToDrive(params: {
  blob: Blob;
  fileName: string;
  reportCount: number;
  accessToken: string;
}): Promise<{
  file: DriveFileEntry;
  folder: DriveFileEntry;
}> {
  const { blob, fileName, reportCount, accessToken } = params;
  const rootFolder = await findOrCreateDriveFolder(
    DRIVE_ROOT_FOLDER_NAME,
    null,
    'Root archive for Jiang Nan Store Inspection Checklist (IQAF-005) reports and evidence photos.',
    accessToken
  );
  const mergedFolder = await findOrCreateDriveFolder(
    getMergedReportsFolderName(),
    rootFolder.id,
    'Merged multi-branch / multi-date IQAF-005 inspection PDF reports',
    accessToken
  );

  const file = await uploadBlobToDriveFolder({
    blob,
    fileName,
    mimeType: 'application/pdf',
    folderId: mergedFolder.id,
    description: `Consolidated IQAF-005 Store Inspection PDF (${reportCount} reports)`,
    appProperties: {
      fileCategory: 'merged_report_pdf',
      reportCount: String(reportCount),
    },
    accessToken,
  });

  return { file, folder: mergedFolder };
}

/**
 * Uploads a single checklist item photo proof into the report's organized
 * "Uploaded Evidence Photos" folder in Google Drive, further organized by Section subfolder.
 */
export async function uploadPhotoProofToDrive(params: {
  report: InspectionReport;
  itemNumber: number;
  photo: PhotoProof;
  photoIndex?: number;
  accessToken: string;
  overwriteExisting?: boolean;
}): Promise<{
  file: DriveFileEntry;
  folders: ReportDriveFolders;
}> {
  const {
    report,
    itemNumber,
    photo,
    photoIndex,
    accessToken,
    overwriteExisting,
  } = params;
  const folders = await ensureReportDriveFolders(report, accessToken);
  const section = CHECKLIST_SECTIONS.find((sec) =>
    sec.items.some((it) => it.number === itemNumber)
  );
  const itemDef = section?.items.find((it) => it.number === itemNumber);

  // Also organize photos inside a Section subfolder under "Uploaded Evidence Photos"
  const sectionFolderName = section
    ? sanitizeFolderSegment(
        `Section ${section.code} - ${section.title}`,
        `Section ${section.code}`
      )
    : 'General Checklist Items';

  const sectionPhotoFolder = await findOrCreateDriveFolder(
    sectionFolderName,
    folders.photosSubfolder.id,
    `Evidence photos for ${sectionFolderName}`,
    accessToken
  );

  const fileName = buildOrganizedPhotoFileName({
    report,
    itemNumber,
    sectionCode: section?.code,
    sectionTitle: section?.title,
    photo,
    photoIndex,
  });

  const { blob, mimeType } = dataUrlToBlob(photo.dataUrl);
  const reportNo = formatReportNo(
    report.meta.storeLocation,
    report.meta.dateOfInspection,
    report.meta.reportSequence
  );

  let existingFileId: string | null = null;
  if (overwriteExisting !== false) {
    const existing = await findFileInDriveFolder(
      fileName,
      sectionPhotoFolder.id,
      accessToken
    );
    existingFileId = existing?.id ?? null;
  }

  const resp = report.responses[itemNumber];
  const descriptionParts = [
    `Report: ${reportNo}`,
    `Branch: ${report.meta.storeLocation || 'N/A'}`,
    `Item #${itemNumber} (${section?.code || ''}. ${section?.title || ''}): ${
      itemDef?.text || ''
    }`,
    `Complied: ${resp?.complied || 'Unanswered'}`,
    photo.caption ? `Caption: ${photo.caption}` : '',
    resp?.deviation ? `Deviation: ${resp.deviation}` : '',
    photo.capturedAt ? `Captured: ${photo.capturedAt}` : '',
  ].filter(Boolean);

  const file = await uploadBlobToDriveFolder({
    blob,
    fileName,
    mimeType,
    folderId: sectionPhotoFolder.id,
    description: descriptionParts.join(' | '),
    appProperties: {
      reportId: report.id,
      reportNo,
      itemNumber: String(itemNumber),
      photoId: photo.id,
      sectionCode: section?.code || '',
      fileCategory: 'photo_proof',
    },
    existingFileId,
    accessToken,
  });

  return { file, folders };
}

/**
 * Lists all report documents and evidence photos stored in Google Drive for a given report.
 */
export async function getReportDriveSnapshot(
  report: InspectionReport,
  accessToken: string
): Promise<ReportDriveSnapshot> {
  const folders = await ensureReportDriveFolders(report, accessToken);

  // List report documents directly inside reportsSubfolder
  const reportFiles = await listDriveFolderFiles(
    folders.reportsSubfolder.id,
    accessToken
  );

  // List photos both directly inside photosSubfolder and inside any Section subfolders
  const qSubfolders = `'${escapeDriveQueryValue(
    folders.photosSubfolder.id
  )}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`;
  const subfoldersData = await driveFetchJson<{ files?: DriveFileEntry[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      qSubfolders
    )}&fields=files(id,name)&pageSize=50`,
    accessToken
  );

  const directPhotos = await listDriveFolderFiles(
    folders.photosSubfolder.id,
    accessToken
  );
  const sectionPhotoLists = await Promise.all(
    (subfoldersData.files ?? []).map((sub) =>
      listDriveFolderFiles(sub.id, accessToken)
    )
  );

  const photoFiles = [...directPhotos, ...sectionPhotoLists.flat()].sort(
    (a, b) => a.name.localeCompare(b.name)
  );

  return {
    folders,
    reportFiles,
    photoFiles,
  };
}

/**
 * Performs a complete organized sync of the active report to Google Drive:
 * - Generates and uploads PDF (.pdf), Word (.docx), and Excel (.xlsx) reports
 *   into `<Root> / <Branch> / <Report No. (Date)> / Downloaded Reports (PDF, Word, Excel)`
 * - Uploads all attached checklist item photos into
 *   `<Root> / <Branch> / <Report No. (Date)> / Uploaded Evidence Photos / Section <Code> - <Title>`
 */
export async function syncCompleteReportAndPhotosToDrive(params: {
  report: InspectionReport;
  pdfOptions: PdfExportOptions;
  accessToken: string;
  includeFormats?: { pdf?: boolean; docx?: boolean; xlsx?: boolean };
  overwriteExisting?: boolean;
  onProgress?: (statusText: string, current: number, total: number) => void;
}): Promise<{
  folders: ReportDriveFolders;
  uploadedReports: DriveFileEntry[];
  uploadedPhotos: DriveFileEntry[];
}> {
  const {
    report,
    pdfOptions,
    accessToken,
    includeFormats = { pdf: true, docx: true, xlsx: true },
    overwriteExisting = true,
    onProgress,
  } = params;

  const indexedPhotos = collectIndexedPhotos(report);
  const reportFormatCount =
    (includeFormats.pdf !== false ? 1 : 0) +
    (includeFormats.docx !== false ? 1 : 0) +
    (includeFormats.xlsx !== false ? 1 : 0);
  const totalSteps = 1 + reportFormatCount + indexedPhotos.length;
  let currentStep = 0;

  onProgress?.(
    'Creating organized Google Drive folder hierarchy...',
    ++currentStep,
    totalSteps
  );
  const folders = await ensureReportDriveFolders(report, accessToken);

  const uploadedReports: DriveFileEntry[] = [];

  if (includeFormats.pdf !== false) {
    onProgress?.(
      'Generating & uploading PDF Inspection Report...',
      ++currentStep,
      totalSteps
    );
    const { blob, fileName } = await buildInspectionPdfBlob(report, pdfOptions);
    const { file } = await uploadDownloadedReportToDrive({
      report,
      blob,
      fileName,
      mimeType: 'application/pdf',
      accessToken,
      overwriteExisting,
    });
    uploadedReports.push(file);
  }

  if (includeFormats.docx !== false) {
    onProgress?.(
      'Generating & uploading Word (.docx) Inspection Report...',
      ++currentStep,
      totalSteps
    );
    const { blob, fileName } = await exportInspectionToDocx(report, pdfOptions, {
      skipDownload: true,
    });
    const { file } = await uploadDownloadedReportToDrive({
      report,
      blob,
      fileName,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      accessToken,
      overwriteExisting,
    });
    uploadedReports.push(file);
  }

  if (includeFormats.xlsx !== false) {
    onProgress?.(
      'Generating & uploading Excel (.xlsx) Inspection Workbook...',
      ++currentStep,
      totalSteps
    );
    const { blob, fileName } = await exportInspectionToExcel(report, {
      skipDownload: true,
    });
    const { file } = await uploadDownloadedReportToDrive({
      report,
      blob,
      fileName,
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      accessToken,
      overwriteExisting,
    });
    uploadedReports.push(file);
  }

  const uploadedPhotos: DriveFileEntry[] = [];
  for (const entry of indexedPhotos) {
    onProgress?.(
      `Uploading Photo #${entry.photoIndex} (Item #${entry.itemNumber} - Section ${entry.sectionCode})...`,
      ++currentStep,
      totalSteps
    );
    const { file } = await uploadPhotoProofToDrive({
      report,
      itemNumber: entry.itemNumber,
      photo: entry.photo,
      photoIndex: entry.photoIndex,
      accessToken,
      overwriteExisting,
    });
    uploadedPhotos.push(file);
  }

  return {
    folders,
    uploadedReports,
    uploadedPhotos,
  };
}

export async function deleteDriveFile(
  fileId: string,
  accessToken: string
): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}`;
  await driveFetchJson<void>(url, accessToken, {
    method: 'DELETE',
  });
}
