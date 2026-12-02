import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  createBlankInspection,
  createEmptyResponse,
} from '../data/checklistData';
import type {
  ChecklistHistoryEntry,
  InspectionReport,
  ItemResponse,
  SignOffEntry,
  SignOffRoleKey,
  StoredPhotoRecord,
} from '../types/inspection';

const DB_NAME = 'iqaf005_store_inspection_db';
const DB_VERSION = 3;
const STORE_DRAFTS = 'drafts';
const STORE_REPORTS = 'reports';
const STORE_PHOTOS = 'photos';
const STORE_SYNC_META = 'sync_meta';
const STORE_HISTORY = 'report_history';
const ACTIVE_DRAFT_KEY = 'active_draft';
const ACTIVE_SYNC_STATE_KEY = 'active_sync_state';

const LEGACY_DRAFT_KEY = 'iqaf005_active_draft_v1';
const LEGACY_HISTORY_KEY = 'iqaf005_saved_history_v1';

export interface ActiveDraftSyncState {
  reportId: string;
  hasUnsavedCloudChanges: boolean;
  lastSyncedAt: string | null;
  dirtyFull: boolean;
  dirtyMeta: boolean;
  dirtyItemNumbers: number[];
  dirtySignOffKeys: SignOffRoleKey[];
  dirtyPhotoIds: string[];
  updatedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;

      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_REPORTS)) {
        db.createObjectStore(STORE_REPORTS, { keyPath: 'id' });
      }

      let photoStore: IDBObjectStore | null = null;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        photoStore = db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
      } else if (tx) {
        photoStore = tx.objectStore(STORE_PHOTOS);
      }
      if (photoStore && !photoStore.indexNames.contains('by_reportId')) {
        photoStore.createIndex('by_reportId', 'reportId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SYNC_META)) {
        db.createObjectStore(STORE_SYNC_META, { keyPath: 'key' });
      }

      let historyStore: IDBObjectStore | null = null;
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        historyStore = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
      } else if (tx) {
        historyStore = tx.objectStore(STORE_HISTORY);
      }
      if (historyStore && !historyStore.indexNames.contains('by_reportId')) {
        historyStore.createIndex('by_reportId', 'reportId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  return dbPromise;
}

export function isLocalStorageQuotaError(err: unknown): boolean {
  if (!err) return false;
  const name =
    typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    name === 'QuotaExceededError' ||
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('storage full')
  );
}

function normalizeReport(
  raw: InspectionReport | null | undefined
): InspectionReport {
  if (!raw || !raw.meta || !raw.responses) {
    return createBlankInspection();
  }
  const normalizedResponses: Record<number, ItemResponse> = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    const existing = raw.responses[item.number];
    normalizedResponses[item.number] = existing
      ? {
          complied: existing.complied ?? '',
          deviation: existing.deviation ?? '',
          correctiveAction: existing.correctiveAction ?? '',
          photos: Array.isArray(existing.photos)
            ? existing.photos.map((ph) =>
                ph.uploadState === 'uploading'
                  ? {
                      ...ph,
                      // Interrupted uploads from an earlier session resume cleanly as 'local'
                      // so BackgroundSync can automatically re-attempt without false error alerts.
                      uploadState: 'local' as const,
                      uploadError: undefined,
                      uploadErrorCode: undefined,
                    }
                  : ph
              )
            : [],
        }
      : createEmptyResponse();
  }
  const defaultDate = raw.meta.dateOfInspection || '';
  const normalizeSignOffEntry = (entry?: Partial<SignOffEntry>): SignOffEntry => ({
    printedName: entry?.printedName ?? '',
    date: entry?.date ?? defaultDate,
    signatureDataUrl: entry?.signatureDataUrl ?? null,
  });

  return {
    ...raw,
    meta: {
      ...raw.meta,
      timeOfInspectionEnded: raw.meta.timeOfInspectionEnded ?? '',
    },
    responses: normalizedResponses,
    signOffs: {
      performedBy: normalizeSignOffEntry(raw.signOffs?.performedBy),
      acknowledgedBy: normalizeSignOffEntry(raw.signOffs?.acknowledgedBy),
      notedBy: normalizeSignOffEntry(raw.signOffs?.notedBy),
      reviewedBy: normalizeSignOffEntry(raw.signOffs?.reviewedBy),
      approvedBy: normalizeSignOffEntry(raw.signOffs?.approvedBy),
    },
  };
}

export function extractPhotoRecordsFromReport(
  report: InspectionReport
): StoredPhotoRecord[] {
  const records: StoredPhotoRecord[] = [];
  for (const section of CHECKLIST_SECTIONS) {
    for (const item of section.items) {
      const resp = report.responses[item.number];
      if (!resp || !resp.photos.length) continue;
      for (const photo of resp.photos) {
        records.push({
          id: photo.id,
          reportId: report.id,
          storeLocation: report.meta.storeLocation || 'Untitled Store',
          inspectionDate: report.meta.dateOfInspection || '',
          itemNumber: item.number,
          sectionCode: section.code,
          sectionTitle: section.title,
          itemText: item.text,
          complied: resp.complied,
          deviation: resp.deviation,
          caption: photo.caption,
          capturedAt: photo.capturedAt,
          fileName: photo.fileName,
          dataUrl: photo.dataUrl,
        });
      }
    }
  }
  return records;
}

function collectPhotoIdsFromReport(report: InspectionReport | undefined): Set<string> {
  const ids = new Set<string>();
  if (!report?.responses) return ids;
  for (const resp of Object.values(report.responses)) {
    if (!resp?.photos) continue;
    for (const ph of resp.photos) {
      if (ph?.id) ids.add(ph.id);
    }
  }
  return ids;
}

function arePhotoRecordsEqual(a: StoredPhotoRecord, b: StoredPhotoRecord): boolean {
  return (
    a.reportId === b.reportId &&
    a.storeLocation === b.storeLocation &&
    a.inspectionDate === b.inspectionDate &&
    a.itemNumber === b.itemNumber &&
    a.sectionCode === b.sectionCode &&
    a.complied === b.complied &&
    a.deviation === b.deviation &&
    a.caption === b.caption &&
    a.capturedAt === b.capturedAt &&
    a.fileName === b.fileName &&
    a.dataUrl.length === b.dataUrl.length &&
    a.dataUrl === b.dataUrl
  );
}

function syncReportPhotosInTransaction(
  photoStore: IDBObjectStore,
  report: InspectionReport,
  _preservePhotoIds?: Set<string>
): void {
  const desired = extractPhotoRecordsFromReport(report);
  const desiredById = new Map(desired.map((rec) => [rec.id, rec]));

  const handleExistingList = (existingForReport: StoredPhotoRecord[]) => {
    const existingById = new Map(existingForReport.map((r) => [r.id, r]));

    for (const [id, nextRec] of desiredById) {
      const prevRec = existingById.get(id);
      if (!prevRec || !arePhotoRecordsEqual(prevRec, nextRec)) {
        photoStore.put(nextRec);
      }
    }
    // Note: Existing photos in STORE_PHOTOS are intentionally NEVER deleted here.
    // All uploaded photos are kept independently in the Photo Vault so accidental
    // removals on the checklist form never destroy the photo in the vault.
  };

  if (photoStore.indexNames.contains('by_reportId')) {
    const idxReq = photoStore
      .index('by_reportId')
      .getAll(IDBKeyRange.only(report.id));
    idxReq.onsuccess = () => {
      handleExistingList((idxReq.result ?? []) as StoredPhotoRecord[]);
    };
    idxReq.onerror = () => {
      for (const rec of desired) photoStore.put(rec);
    };
  } else {
    for (const rec of desired) photoStore.put(rec);
  }
}

export async function loadActiveDraftFromDb(): Promise<InspectionReport> {
  try {
    const db = await openDatabase();
    const record = await new Promise<
      { key: string; report: InspectionReport } | undefined
    >((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_DRAFTS).get(ACTIVE_DRAFT_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (record?.report) {
      return normalizeReport(record.report);
    }

    // Migrate legacy localStorage draft if present
    const legacyRaw = localStorage.getItem(LEGACY_DRAFT_KEY);
    if (legacyRaw) {
      const parsed = normalizeReport(JSON.parse(legacyRaw) as InspectionReport);
      await saveActiveDraftToDb(parsed);
      return parsed;
    }
    return createBlankInspection();
  } catch {
    try {
      const legacyRaw = localStorage.getItem(LEGACY_DRAFT_KEY);
      if (legacyRaw) {
        return normalizeReport(JSON.parse(legacyRaw) as InspectionReport);
      }
    } catch {
      // ignore
    }
    return createBlankInspection();
  }
}

export async function saveActiveDraftToDb(
  report: InspectionReport
): Promise<void> {
  const db = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORE_DRAFTS, STORE_REPORTS, STORE_PHOTOS],
      'readwrite'
    );
    const draftStore = tx.objectStore(STORE_DRAFTS);
    const reportStore = tx.objectStore(STORE_REPORTS);
    const photoStore = tx.objectStore(STORE_PHOTOS);

    draftStore.put({ key: ACTIVE_DRAFT_KEY, report });

    // Preserve any photos still referenced by the saved snapshot of the same reportId
    const snapReq = reportStore.get(report.id);
    snapReq.onsuccess = () => {
      const savedSnap = snapReq.result as InspectionReport | undefined;
      const preserveIds = collectPhotoIdsFromReport(savedSnap);
      syncReportPhotosInTransaction(photoStore, report, preserveIds);
    };
    snapReq.onerror = () => {
      syncReportPhotosInTransaction(photoStore, report, new Set());
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadDraftSyncStateFromDb(): Promise<ActiveDraftSyncState | null> {
  try {
    const db = await openDatabase();
    const record = await new Promise<
      ({ key: string } & ActiveDraftSyncState) | undefined
    >((resolve, reject) => {
      const tx = db.transaction(STORE_SYNC_META, 'readonly');
      const req = tx.objectStore(STORE_SYNC_META).get(ACTIVE_SYNC_STATE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;
    return {
      reportId: record.reportId,
      hasUnsavedCloudChanges: Boolean(record.hasUnsavedCloudChanges),
      lastSyncedAt: record.lastSyncedAt ?? null,
      dirtyFull: Boolean(record.dirtyFull),
      dirtyMeta: Boolean(record.dirtyMeta),
      dirtyItemNumbers: Array.isArray(record.dirtyItemNumbers)
        ? record.dirtyItemNumbers
        : [],
      dirtySignOffKeys: Array.isArray(record.dirtySignOffKeys)
        ? record.dirtySignOffKeys
        : [],
      dirtyPhotoIds: Array.isArray(record.dirtyPhotoIds)
        ? record.dirtyPhotoIds
        : [],
      updatedAt: record.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function saveDraftSyncStateToDb(
  state: ActiveDraftSyncState
): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SYNC_META, 'readwrite');
      tx.objectStore(STORE_SYNC_META).put({
        key: ACTIVE_SYNC_STATE_KEY,
        ...state,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal fallback
  }
}

export async function loadSavedReportsFromDb(): Promise<InspectionReport[]> {
  try {
    const db = await openDatabase();
    const records = await new Promise<InspectionReport[]>((resolve, reject) => {
      const tx = db.transaction(STORE_REPORTS, 'readonly');
      const req = tx.objectStore(STORE_REPORTS).getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });

    if (records.length > 0) {
      return records
        .map((r) => normalizeReport(r))
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    }

    // Migrate legacy localStorage history if present
    const legacyRaw = localStorage.getItem(LEGACY_HISTORY_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed.map((r: InspectionReport) =>
          normalizeReport(r)
        );
        for (const r of normalized) {
          await saveReportSnapshotToDb(r);
        }
        return normalized;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export async function saveReportSnapshotToDb(
  report: InspectionReport
): Promise<void> {
  const db = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORE_DRAFTS, STORE_REPORTS, STORE_PHOTOS],
      'readwrite'
    );
    const draftStore = tx.objectStore(STORE_DRAFTS);
    const reportStore = tx.objectStore(STORE_REPORTS);
    const photoStore = tx.objectStore(STORE_PHOTOS);

    reportStore.put(report);

    const draftReq = draftStore.get(ACTIVE_DRAFT_KEY);
    draftReq.onsuccess = () => {
      const draftRecord = draftReq.result as
        | { key: string; report?: InspectionReport }
        | undefined;
      const preserveIds =
        draftRecord?.report?.id === report.id
          ? collectPhotoIdsFromReport(draftRecord.report)
          : new Set<string>();
      syncReportPhotosInTransaction(photoStore, report, preserveIds);
    };
    draftReq.onerror = () => {
      syncReportPhotosInTransaction(photoStore, report, new Set());
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteSavedReportFromDb(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_REPORTS], 'readwrite');
    const reportStore = tx.objectStore(STORE_REPORTS);
    // Note: STORE_PHOTOS is intentionally preserved so photos remain safely stored
    // in the separate Photo Vault even if a checklist snapshot is deleted.
    reportStore.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAllStoredPhotosFromDb(): Promise<StoredPhotoRecord[]> {
  try {
    const db = await openDatabase();
    const records = await new Promise<StoredPhotoRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readonly');
      const req = tx.objectStore(STORE_PHOTOS).getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
    return records.sort((a, b) =>
      (b.capturedAt || '').localeCompare(a.capturedAt || '')
    );
  } catch {
    return [];
  }
}

export async function upsertStoredPhotoInDb(
  record: StoredPhotoRecord
): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteStoredPhotoFromDb(photoId: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).delete(photoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const SIGN_OFF_ROLE_LABELS: Record<keyof InspectionReport['signOffs'], string> = {
  performedBy: 'Performed By',
  acknowledgedBy: 'Acknowledged By',
  notedBy: 'Noted By',
  reviewedBy: 'Reviewed By',
  approvedBy: 'Approved By',
};

function clipHistorySnippet(text: string, maxLen = 40): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Cleared';
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export function hasReportMeaningfulDifference(
  current: InspectionReport,
  previous?: InspectionReport | null
): boolean {
  if (!previous) return true;

  if (
    (current.meta.storeLocation || '') !== (previous.meta.storeLocation || '') ||
    (current.meta.dateOfInspection || '') !==
      (previous.meta.dateOfInspection || '') ||
    (current.meta.timeOfInspection || '') !==
      (previous.meta.timeOfInspection || '') ||
    (current.meta.timeOfInspectionEnded || '') !==
      (previous.meta.timeOfInspectionEnded || '') ||
    (current.meta.inspectedBy || '') !== (previous.meta.inspectedBy || '') ||
    (current.meta.reportSequence ?? 1) !== (previous.meta.reportSequence ?? 1)
  ) {
    return true;
  }

  for (const item of ALL_CHECKLIST_ITEMS) {
    const currR = current.responses[item.number] ?? createEmptyResponse();
    const prevR = previous.responses[item.number] ?? createEmptyResponse();
    if (
      currR.complied !== prevR.complied ||
      currR.deviation.trim() !== prevR.deviation.trim() ||
      currR.correctiveAction.trim() !== prevR.correctiveAction.trim() ||
      currR.photos.length !== prevR.photos.length
    ) {
      return true;
    }
    for (let i = 0; i < currR.photos.length; i++) {
      const cp = currR.photos[i];
      const pp = prevR.photos[i];
      if (
        !pp ||
        cp.id !== pp.id ||
        (cp.caption || '').trim() !== (pp.caption || '').trim()
      ) {
        return true;
      }
    }
  }

  const signOffKeys = Object.keys(
    SIGN_OFF_ROLE_LABELS
  ) as Array<keyof InspectionReport['signOffs']>;
  for (const roleKey of signOffKeys) {
    const currS = current.signOffs?.[roleKey];
    const prevS = previous.signOffs?.[roleKey];
    if (
      (currS?.printedName || '').trim() !== (prevS?.printedName || '').trim() ||
      (currS?.date || '') !== (prevS?.date || '') ||
      (currS?.signatureDataUrl || null) !== (prevS?.signatureDataUrl || null)
    ) {
      return true;
    }
  }

  return false;
}

export function summarizeReportDifferenceForHistory(
  current: InspectionReport,
  previous?: InspectionReport | null
): string {
  if (!previous) {
    return 'Checklist version snapshot recorded';
  }
  const changes: string[] = [];

  if (
    (current.meta.storeLocation || '') !== (previous.meta.storeLocation || '')
  ) {
    changes.push(
      `Branch: ${previous.meta.storeLocation || 'None'} → ${current.meta.storeLocation || 'Cleared'}`
    );
  }
  if (
    (current.meta.dateOfInspection || '') !==
    (previous.meta.dateOfInspection || '')
  ) {
    changes.push(
      `Date: ${previous.meta.dateOfInspection || 'None'} → ${current.meta.dateOfInspection || 'Cleared'}`
    );
  }
  if (
    (current.meta.timeOfInspection || '') !==
    (previous.meta.timeOfInspection || '')
  ) {
    changes.push(
      `Start Time: ${previous.meta.timeOfInspection || 'None'} → ${current.meta.timeOfInspection || 'Cleared'}`
    );
  }
  if (
    (current.meta.timeOfInspectionEnded || '') !==
    (previous.meta.timeOfInspectionEnded || '')
  ) {
    changes.push(
      `Time Ended: ${previous.meta.timeOfInspectionEnded || 'None'} → ${current.meta.timeOfInspectionEnded || 'Cleared'}`
    );
  }
  if (
    (current.meta.inspectedBy || '') !== (previous.meta.inspectedBy || '')
  ) {
    changes.push(
      `Inspected By: ${previous.meta.inspectedBy || 'None'} → ${current.meta.inspectedBy || 'Cleared'}`
    );
  }
  if (
    (current.meta.reportSequence ?? 1) !== (previous.meta.reportSequence ?? 1)
  ) {
    changes.push(
      `Report Seq: #${previous.meta.reportSequence ?? 1} → #${current.meta.reportSequence ?? 1}`
    );
  }

  const answerChanges: string[] = [];
  const deviationChanges: string[] = [];
  const actionChanges: string[] = [];
  const photoChanges: string[] = [];
  const captionChanges: string[] = [];

  for (const item of ALL_CHECKLIST_ITEMS) {
    const currR = current.responses[item.number] ?? createEmptyResponse();
    const prevR = previous.responses[item.number] ?? createEmptyResponse();

    if (currR.complied !== prevR.complied) {
      answerChanges.push(
        `#${item.number} (${prevR.complied || 'Blank'} → ${currR.complied || 'Cleared'})`
      );
    }
    if (currR.deviation.trim() !== prevR.deviation.trim()) {
      deviationChanges.push(
        `#${item.number} ("${clipHistorySnippet(currR.deviation)}")`
      );
    }
    if (currR.correctiveAction.trim() !== prevR.correctiveAction.trim()) {
      actionChanges.push(
        `#${item.number} ("${clipHistorySnippet(currR.correctiveAction)}")`
      );
    }

    const prevPhotoMap = new Map(prevR.photos.map((p) => [p.id, p]));
    const currPhotoMap = new Map(currR.photos.map((p) => [p.id, p]));
    let addedCount = 0;
    let removedCount = 0;

    for (const [pid, cp] of currPhotoMap.entries()) {
      const pp = prevPhotoMap.get(pid);
      if (!pp) {
        addedCount++;
      } else if ((cp.caption || '').trim() !== (pp.caption || '').trim()) {
        captionChanges.push(
          `#${item.number} ("${clipHistorySnippet(cp.caption || '')}")`
        );
      }
    }
    for (const pid of prevPhotoMap.keys()) {
      if (!currPhotoMap.has(pid)) {
        removedCount++;
      }
    }

    if (addedCount > 0 && removedCount > 0) {
      photoChanges.push(
        `#${item.number} (+${addedCount}/-${removedCount} photos)`
      );
    } else if (addedCount > 0) {
      photoChanges.push(
        `#${item.number} (+${addedCount} ${addedCount === 1 ? 'photo' : 'photos'})`
      );
    } else if (removedCount > 0) {
      photoChanges.push(
        `#${item.number} (-${removedCount} ${removedCount === 1 ? 'photo' : 'photos'})`
      );
    }
  }

  if (answerChanges.length > 0) {
    const sample = answerChanges.slice(0, 5).join(', ');
    changes.push(
      `Status: ${sample}${answerChanges.length > 5 ? ` +${answerChanges.length - 5} more` : ''}`
    );
  }
  if (deviationChanges.length > 0) {
    const sample = deviationChanges.slice(0, 3).join(', ');
    changes.push(
      `Deviation: ${sample}${deviationChanges.length > 3 ? ` +${deviationChanges.length - 3} more` : ''}`
    );
  }
  if (actionChanges.length > 0) {
    const sample = actionChanges.slice(0, 3).join(', ');
    changes.push(
      `Corrective Action: ${sample}${actionChanges.length > 3 ? ` +${actionChanges.length - 3} more` : ''}`
    );
  }
  if (photoChanges.length > 0) {
    const sample = photoChanges.slice(0, 4).join(', ');
    changes.push(
      `Photos: ${sample}${photoChanges.length > 4 ? ` +${photoChanges.length - 4} more` : ''}`
    );
  }
  if (captionChanges.length > 0) {
    const sample = captionChanges.slice(0, 3).join(', ');
    changes.push(
      `Photo Caption: ${sample}${captionChanges.length > 3 ? ` +${captionChanges.length - 3} more` : ''}`
    );
  }

  const signOffKeys = Object.keys(
    SIGN_OFF_ROLE_LABELS
  ) as Array<keyof InspectionReport['signOffs']>;
  for (const roleKey of signOffKeys) {
    const label = SIGN_OFF_ROLE_LABELS[roleKey];
    const currS = current.signOffs?.[roleKey];
    const prevS = previous.signOffs?.[roleKey];
    if (
      (currS?.printedName || '').trim() !== (prevS?.printedName || '').trim()
    ) {
      changes.push(
        `${label} Name → "${clipHistorySnippet(currS?.printedName || '', 32)}"`
      );
    }
    if ((currS?.date || '') !== (prevS?.date || '')) {
      changes.push(`${label} Date → ${currS?.date || 'Cleared'}`);
    }
    if ((currS?.signatureDataUrl || null) !== (prevS?.signatureDataUrl || null)) {
      changes.push(
        `${label} Signature ${
          !currS?.signatureDataUrl
            ? 'cleared'
            : !prevS?.signatureDataUrl
              ? 'signed'
              : 'updated'
        }`
      );
    }
  }

  return changes.length > 0 ? changes.join(' · ') : 'Checklist snapshot saved';
}

export function buildChecklistHistoryEntry(params: {
  report: InspectionReport;
  previousReport?: InspectionReport | null;
  syncVersion: number;
  actorName: string;
  actionLabel: string;
}): ChecklistHistoryEntry {
  const { report, previousReport, syncVersion, actorName, actionLabel } = params;
  let answered = 0;
  let yes = 0;
  let no = 0;
  let na = 0;
  let photoCount = 0;

  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = report.responses[item.number];
    if (!r) continue;
    if (r.complied) answered++;
    if (r.complied === 'Yes') yes++;
    if (r.complied === 'No') no++;
    if (r.complied === 'N/A') na++;
    photoCount += r.photos.length;
  }
  const applicable = yes + no;
  const complianceRate =
    applicable > 0 ? Math.round((yes / applicable) * 100) : null;

  return {
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    reportId: report.id,
    syncVersion,
    savedAtIso: new Date().toISOString(),
    actorName: actorName.trim() || 'Inspector',
    actionLabel,
    changeSummary: summarizeReportDifferenceForHistory(report, previousReport),
    stats: {
      answered,
      yes,
      no,
      na,
      photoCount,
      complianceRate,
    },
    snapshot: normalizeReport(report),
  };
}

export async function saveChecklistHistoryEntryToDb(
  entry: ChecklistHistoryEntry
): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY, 'readwrite');
      const store = tx.objectStore(STORE_HISTORY);
      store.put(entry);

      // Keep at most 200 recent versions per report in IndexedDB
      if (store.indexNames.contains('by_reportId')) {
        const idxReq = store
          .index('by_reportId')
          .getAll(IDBKeyRange.only(entry.reportId));
        idxReq.onsuccess = () => {
          const allForReport = (
            (idxReq.result ?? []) as ChecklistHistoryEntry[]
          ).sort((a, b) =>
            (b.savedAtIso || '').localeCompare(a.savedAtIso || '')
          );
          for (const old of allForReport.slice(200)) {
            store.delete(old.id);
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal history write fallback
  }
}

export async function loadChecklistHistoryForReportFromDb(
  reportId: string
): Promise<ChecklistHistoryEntry[]> {
  try {
    const db = await openDatabase();
    const list = await new Promise<ChecklistHistoryEntry[]>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_HISTORY, 'readonly');
        const store = tx.objectStore(STORE_HISTORY);
        if (store.indexNames.contains('by_reportId')) {
          const req = store
            .index('by_reportId')
            .getAll(IDBKeyRange.only(reportId));
          req.onsuccess = () => resolve(req.result ?? []);
          req.onerror = () => reject(req.error);
        } else {
          const req = store.getAll();
          req.onsuccess = () => {
            const all = (req.result ?? []) as ChecklistHistoryEntry[];
            resolve(all.filter((e) => e.reportId === reportId));
          };
          req.onerror = () => reject(req.error);
        }
      }
    );
    return list
      .map((item) => ({
        ...item,
        snapshot: normalizeReport(item.snapshot),
      }))
      .sort((a, b) => (b.savedAtIso || '').localeCompare(a.savedAtIso || ''));
  } catch {
    return [];
  }
}
