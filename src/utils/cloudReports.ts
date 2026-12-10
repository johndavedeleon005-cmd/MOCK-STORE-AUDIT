import {
  Timestamp,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  FORM_DOCUMENTATION_NO,
  FORM_REVISION_NO,
  TOTAL_ITEMS_COUNT,
  createEmptyResponse,
  normalizeReportSequence,
} from '../data/checklistData';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isFirestoreEnabled,
} from '../firebase';
import type {
  ChecklistHistoryEntry,
  ComplianceStatus,
  InspectionReport,
  ItemResponse,
  PhotoProof,
  ReportAccessRole,
  ReportCollaborationInfo,
  ShareLinkPreview,
  ShareLinkRole,
  SignOffRoleKey,
  StoredPhotoRecord,
} from '../types/inspection';
import {
  ensureSafePhotoDataUrl,
  ensureSafeSignatureDataUrl,
  MAX_FIRESTORE_PHOTO_DATAURL_CHARS,
  normalizeUploadedPhotoFileName,
} from './imageUtils';
import { resolveCurrentAccountActorName } from './accountAuth';
import {
  isStaticHostEnvironment,
  realtimeSync,
} from './realtimeSync';

export interface CloudReportSummary {
  id: string;
  ownerId: string;
  ownerName: string;
  accessRole: ReportAccessRole;
  documentationNo: string;
  revisionNo: string;
  dateOfInspection: string;
  storeLocation: string;
  reportSequence?: number;
  timeOfInspection: string;
  timeOfInspectionEnded?: string;
  inspectedBy: string;
  stats: {
    answered: number;
    yes: number;
    no: number;
    na: number;
    photoCount: number;
  };
  photoIds: string[];
  sharedWithEmails: string[];
  editorEmails: string[];
  activeShareLinkId: string | null;
  activeShareRole: ShareLinkRole;
  syncVersion: number;
  lastEditedByUid: string;
  lastEditedByName: string;
  updatedAtIso: string;
  createdAtIso: string;
}

export interface ReportDirtyDelta {
  full: boolean;
  meta: boolean;
  itemNumbers: number[];
  signOffKeys: SignOffRoleKey[];
  photoIds?: string[];
}

export interface LoadedCloudReport {
  report: InspectionReport;
  collaboration: ReportCollaborationInfo;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_COLLABORATORS = 25;
const MAX_PHOTO_IDS = 250;

// Per-report async queue to prevent concurrent Master Gate / stats / version race conditions
const reportWriteQueues = new Map<string, Promise<unknown>>();
// Cache of `${uid}:${reportId}` -> confirmed server ownerId for reports verified to exist online
const ensuredReportIds = new Map<string, string>();

// Session circuit-breakers separating Firestore write quota from read quota so a read quota limit
// never disables Firestore writes, and vice-versa.
let firestoreQuotaExhausted = !isFirestoreEnabled;
let firestoreReadQuotaExhausted = !isFirestoreEnabled;
// Session circuit-breaker when deployed on a static host (e.g., GitHub Pages / nginx)
// where Express `/api/cloud/*` routes do not exist and return HTTP 405/404 or HTML.
let serverCloudApiUnavailable = isStaticHostEnvironment();
const serverCloudListeners = new Set<() => void>();

interface PublicCloudSeedState {
  reports: Record<string, Record<string, unknown>>;
  photos: Record<string, Record<string, Record<string, unknown>>>;
  vaultPhotos: Record<string, { reportId: string; data: Record<string, unknown> }>;
  shareLinks: Record<string, Record<string, unknown>>;
  history: Record<string, Record<string, Record<string, unknown>>>;
}

const PUBLIC_CLOUD_MIRROR_STORAGE_KEY = 'iqaf005_public_cloud_mirror_v1';

const publicCloudSeedMirror: PublicCloudSeedState = {
  reports: {},
  photos: {},
  vaultPhotos: {},
  shareLinks: {},
  history: {},
};

let publicCloudSeedLoaded = false;
let publicCloudSeedLoadingPromise: Promise<void> | null = null;

function mergeIntoPublicCloudMirror(source: Partial<PublicCloudSeedState>): void {
  if (source.reports && typeof source.reports === 'object') {
    for (const [rId, rData] of Object.entries(source.reports)) {
      if (!rData || typeof rData !== 'object') continue;
      const existing = publicCloudSeedMirror.reports[rId];
      const existingUpdated = String(existing?.updatedAt ?? '');
      const incomingUpdated = String((rData as Record<string, unknown>).updatedAt ?? '');
      if (!existing || incomingUpdated >= existingUpdated) {
        publicCloudSeedMirror.reports[rId] = {
          ...(existing ?? {}),
          ...(rData as Record<string, unknown>),
        };
      }
    }
  }
  if (source.photos && typeof source.photos === 'object') {
    for (const [rId, photoMap] of Object.entries(source.photos)) {
      if (!photoMap || typeof photoMap !== 'object') continue;
      if (!publicCloudSeedMirror.photos[rId]) {
        publicCloudSeedMirror.photos[rId] = {};
      }
      for (const [pId, pData] of Object.entries(photoMap)) {
        if (!pData || typeof pData !== 'object') continue;
        publicCloudSeedMirror.photos[rId][pId] = {
          ...(publicCloudSeedMirror.photos[rId][pId] ?? {}),
          ...(pData as Record<string, unknown>),
        };
      }
    }
  }
  if (source.vaultPhotos && typeof source.vaultPhotos === 'object') {
    for (const [pId, entry] of Object.entries(source.vaultPhotos)) {
      if (!entry || typeof entry !== 'object') continue;
      publicCloudSeedMirror.vaultPhotos[pId] = entry as {
        reportId: string;
        data: Record<string, unknown>;
      };
    }
  }
  if (source.shareLinks && typeof source.shareLinks === 'object') {
    for (const [sId, sData] of Object.entries(source.shareLinks)) {
      if (!sData || typeof sData !== 'object') continue;
      publicCloudSeedMirror.shareLinks[sId] = {
        ...(publicCloudSeedMirror.shareLinks[sId] ?? {}),
        ...(sData as Record<string, unknown>),
      };
    }
  }
  if (source.history && typeof source.history === 'object') {
    for (const [rId, histMap] of Object.entries(source.history)) {
      if (!histMap || typeof histMap !== 'object') continue;
      if (!publicCloudSeedMirror.history[rId]) {
        publicCloudSeedMirror.history[rId] = {};
      }
      for (const [hId, hData] of Object.entries(histMap)) {
        if (!hData || typeof hData !== 'object') continue;
        publicCloudSeedMirror.history[rId][hId] = hData as Record<string, unknown>;
      }
    }
  }
}

function persistPublicCloudSeedMirror(): void {
  if (typeof window === 'undefined') return;
  try {
    // Store reports, shareLinks, and history in localStorage mirror (along with photos if within quota)
    localStorage.setItem(
      PUBLIC_CLOUD_MIRROR_STORAGE_KEY,
      JSON.stringify(publicCloudSeedMirror)
    );
  } catch {
    try {
      // If photo base64 strings exceed localStorage 5MB limit, persist reports/shareLinks/history + lightweight photo metadata
      const compact: PublicCloudSeedState = {
        reports: publicCloudSeedMirror.reports,
        photos: {},
        vaultPhotos: {},
        shareLinks: publicCloudSeedMirror.shareLinks,
        history: publicCloudSeedMirror.history,
      };
      localStorage.setItem(
        PUBLIC_CLOUD_MIRROR_STORAGE_KEY,
        JSON.stringify(compact)
      );
    } catch {
      // ignore storage quota errors
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (ev) => {
    if (ev.key === PUBLIC_CLOUD_MIRROR_STORAGE_KEY && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue) as Partial<PublicCloudSeedState>;
        mergeIntoPublicCloudMirror(parsed);
        notifyServerCloudListeners();
      } catch {
        // ignore
      }
    }
  });
}

async function ensurePublicCloudSeedLoaded(): Promise<void> {
  if (publicCloudSeedLoaded) return;
  if (publicCloudSeedLoadingPromise) return publicCloudSeedLoadingPromise;

  publicCloudSeedLoadingPromise = (async () => {
    if (typeof window !== 'undefined') {
      try {
        const rawLocal = localStorage.getItem(PUBLIC_CLOUD_MIRROR_STORAGE_KEY);
        if (rawLocal) {
          const parsedLocal = JSON.parse(rawLocal) as Partial<PublicCloudSeedState>;
          mergeIntoPublicCloudMirror(parsedLocal);
        }
      } catch {
        // ignore local parse errors
      }

      try {
        const seedRes = await fetch('./cloud-reports-seed.json', {
          cache: 'no-cache',
        });
        if (seedRes.ok && !isStaticHostApiResponse(seedRes)) {
          const seedJson = (await seedRes.json()) as Partial<PublicCloudSeedState>;
          mergeIntoPublicCloudMirror(seedJson);
        }
      } catch {
        // ignore fetch errors when offline
      }
    }
    publicCloudSeedLoaded = true;
  })();

  return publicCloudSeedLoadingPromise;
}

function markServerCloudApiUnavailable(): void {
  if (serverCloudApiUnavailable) {
    realtimeSync.enableFirestoreMode();
    return;
  }
  serverCloudApiUnavailable = true;
  if (activeEventSource) {
    try {
      activeEventSource.close();
    } catch {
      // ignore
    }
    activeEventSource = null;
  }
  realtimeSync.enableFirestoreMode();
  console.info(
    '[CloudSync] Static host detected (/api/cloud unavailable) — using Firebase Firestore + Public Cloud Seed Mirror for real-time cloud sync.'
  );
}

function isStaticHostApiResponse(res: Response): boolean {
  if (res.status === 405 || res.status === 404) return true;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  return contentType.includes('text/html');
}

export const CLIENT_SESSION_ID = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let activeEventSource: EventSource | null = null;
function ensureServerCloudEventStream(): void {
  if (
    typeof window === 'undefined' ||
    typeof EventSource === 'undefined' ||
    serverCloudApiUnavailable
  ) {
    return;
  }
  if (activeEventSource) return;
  try {
    const es = new EventSource('/api/cloud/events');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type?: string };
        if (parsed && parsed.type && parsed.type !== 'connected') {
          notifyServerCloudListeners();
        }
      } catch {
        notifyServerCloudListeners();
      }
    };
    es.onerror = () => {
      try {
        es.close();
      } catch {
        // ignore
      }
      activeEventSource = null;
      if (serverCloudApiUnavailable) return;
      window.setTimeout(() => {
        if (!serverCloudApiUnavailable && serverCloudListeners.size > 0) {
          ensureServerCloudEventStream();
        }
      }, 4000);
    };
    activeEventSource = es;
  } catch {
    activeEventSource = null;
  }
}

export function isQuotaExceededError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const msg = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase();
  return (
    code === 'resource-exhausted' ||
    code === 'storage/quota-exceeded' ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted')
  );
}

function isFirestoreUnavailableError(error: unknown): boolean {
  if (isQuotaExceededError(error)) return true;
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const msg = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'failed-precondition' ||
    code === 'not-found' ||
    msg.includes('client is offline') ||
    msg.includes('does not exist') ||
    msg.includes('deadline-exceeded')
  );
}

function markFirestoreReadQuotaExhausted(): void {
  if (!firestoreReadQuotaExhausted) {
    firestoreReadQuotaExhausted = true;
    realtimeSync.setFirestoreQuotaState({ readExhausted: true });
    console.info(
      '[CloudSync] Firestore read quota reached — using Public Cloud Seed Mirror / Server Cloud SQL for reads while keeping Firestore writes enabled.'
    );
  }
  notifyServerCloudListeners();
}

function markFirestoreQuotaExhausted(): void {
  if (!firestoreQuotaExhausted) {
    firestoreQuotaExhausted = true;
    realtimeSync.setFirestoreQuotaState({ writeExhausted: true });
    console.info(
      '[CloudSync] Switched online write sync to Public Cloud Mirror / Server Cloud SQL database.'
    );
  }
  notifyServerCloudListeners();
}

function notifyServerCloudListeners(): void {
  for (const listener of Array.from(serverCloudListeners)) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

function getMirrorAllReports(): Array<{ id: string; data: Record<string, unknown> }> {
  return Object.entries(publicCloudSeedMirror.reports).map(([id, data]) => ({
    id,
    data,
  }));
}

function getMirrorSingleReport(reportId: string): {
  exists: boolean;
  id: string;
  data: Record<string, unknown> | null;
  photos: Array<{ id: string; data: Record<string, unknown> }>;
} {
  const data = publicCloudSeedMirror.reports[reportId] ?? null;
  const photosMap = publicCloudSeedMirror.photos[reportId] ?? {};
  const photos = Object.entries(photosMap).map(([id, pData]) => ({
    id,
    data: pData,
  }));
  return {
    exists: Boolean(data),
    id: reportId,
    data,
    photos,
  };
}

function applyReportUpsertToMirror(
  reportId: string,
  payload: {
    data: Record<string, unknown>;
    merge?: boolean;
    unionPhotoIds?: string[];
    removePhotoIds?: string[];
    unionSharedWithEmails?: string[];
    removeSharedWithEmails?: string[];
    unionEditorEmails?: string[];
    removeEditorEmails?: string[];
    sessionId?: string;
    editorName?: string;
  }
): { syncVersion: number; updatedAt: string; nextRecord: Record<string, unknown> } {
  const existing = publicCloudSeedMirror.reports[reportId] ?? {};
  const incoming = payload.data ?? {};
  const isMerge = payload.merge !== false;
  const nowIso = new Date().toISOString();
  const base: Record<string, unknown> = isMerge ? { ...existing } : {};

  for (const [k, v] of Object.entries(incoming)) {
    if (
      isMerge &&
      (k === 'responses' || k === 'signOffs' || k === 'stats') &&
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      base[k] &&
      typeof base[k] === 'object' &&
      !Array.isArray(base[k])
    ) {
      base[k] = {
        ...(base[k] as Record<string, unknown>),
        ...(v as Record<string, unknown>),
      };
    } else {
      base[k] = v;
    }
  }

  const mergeStringSet = (
    current: unknown,
    incomingArr: unknown,
    unionArr?: unknown,
    removeArr?: unknown
  ): string[] => {
    const baseArr = Array.isArray(incomingArr)
      ? incomingArr.map(String)
      : Array.isArray(current)
        ? current.map(String)
        : [];
    const set = new Set<string>(baseArr);
    if (Array.isArray(unionArr)) {
      for (const item of unionArr) {
        if (typeof item === 'string' && item) set.add(item);
      }
    }
    if (Array.isArray(removeArr)) {
      for (const item of removeArr) {
        if (typeof item === 'string') set.delete(item);
      }
    }
    return Array.from(set);
  };

  if (
    payload.unionPhotoIds ||
    payload.removePhotoIds ||
    incoming.photoIds !== undefined ||
    existing.photoIds !== undefined
  ) {
    base.photoIds = mergeStringSet(
      existing.photoIds,
      incoming.photoIds,
      payload.unionPhotoIds,
      payload.removePhotoIds
    );
  }

  if (
    payload.unionSharedWithEmails ||
    payload.removeSharedWithEmails ||
    incoming.sharedWithEmails !== undefined ||
    existing.sharedWithEmails !== undefined
  ) {
    base.sharedWithEmails = mergeStringSet(
      existing.sharedWithEmails,
      incoming.sharedWithEmails,
      payload.unionSharedWithEmails,
      payload.removeSharedWithEmails
    );
  }

  if (
    payload.unionEditorEmails ||
    payload.removeEditorEmails ||
    incoming.editorEmails !== undefined ||
    existing.editorEmails !== undefined
  ) {
    base.editorEmails = mergeStringSet(
      existing.editorEmails,
      incoming.editorEmails,
      payload.unionEditorEmails,
      payload.removeEditorEmails
    );
  }

  const prevVersion = Number(existing.syncVersion ?? 0);
  const incomingVersion = Number(incoming.syncVersion ?? 0);
  const nextSyncVersion = Math.max(prevVersion + 1, incomingVersion, 1);

  base.syncVersion = nextSyncVersion;
  if (!base.createdAt) {
    base.createdAt = existing.createdAt ?? nowIso;
  }
  base.updatedAt = nowIso;

  publicCloudSeedMirror.reports[reportId] = base;
  persistPublicCloudSeedMirror();
  return { syncVersion: nextSyncVersion, updatedAt: nowIso, nextRecord: base };
}

async function serverFetchAllReports(): Promise<
  Array<{ id: string; data: Record<string, unknown> }>
> {
  await ensurePublicCloudSeedLoaded();
  if (serverCloudApiUnavailable) {
    return getMirrorAllReports();
  }
  try {
    const res = await fetch('/api/cloud/reports');
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return getMirrorAllReports();
    }
    if (!res.ok) return getMirrorAllReports();
    const json = (await res.json()) as {
      reports?: Array<{ id: string; data: Record<string, unknown> }>;
    };
    const serverList = Array.isArray(json.reports) ? json.reports : [];
    for (const item of serverList) {
      if (item && item.id && item.data) {
        publicCloudSeedMirror.reports[item.id] = item.data;
      }
    }
    return getMirrorAllReports();
  } catch {
    return getMirrorAllReports();
  }
}

async function serverFetchSingleReport(reportId: string): Promise<{
  exists: boolean;
  id: string;
  data: Record<string, unknown> | null;
  photos: Array<{ id: string; data: Record<string, unknown> }>;
}> {
  await ensurePublicCloudSeedLoaded();
  if (serverCloudApiUnavailable) {
    return getMirrorSingleReport(reportId);
  }
  try {
    const res = await fetch(
      `/api/cloud/reports/${encodeURIComponent(reportId)}`
    );
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return getMirrorSingleReport(reportId);
    }
    if (!res.ok) {
      return getMirrorSingleReport(reportId);
    }
    const json = (await res.json()) as {
      exists?: boolean;
      id?: string;
      data?: Record<string, unknown> | null;
      photos?: Array<{ id: string; data: Record<string, unknown> }>;
    };
    if (json.exists && json.data) {
      publicCloudSeedMirror.reports[reportId] = json.data;
      if (Array.isArray(json.photos)) {
        if (!publicCloudSeedMirror.photos[reportId]) {
          publicCloudSeedMirror.photos[reportId] = {};
        }
        for (const p of json.photos) {
          if (p && p.id && p.data) {
            publicCloudSeedMirror.photos[reportId][p.id] = p.data;
          }
        }
      }
      return {
        exists: true,
        id: json.id || reportId,
        data: json.data,
        photos: Array.isArray(json.photos) ? json.photos : [],
      };
    }
    return getMirrorSingleReport(reportId);
  } catch {
    return getMirrorSingleReport(reportId);
  }
}

interface ServerRequestResult {
  ok: boolean;
  status?: number;
  error?: string;
  networkError?: boolean;
  timedOut?: boolean;
}

function buildServerUploadError(
  context: string,
  result: ServerRequestResult
): Error & { code?: string } {
  const detail = result.error
    ? result.error
    : typeof result.status === 'number'
      ? `HTTP ${result.status}`
      : result.timedOut
        ? 'Request timed out'
        : 'Connection failed';
  const err = new Error(`${context} (${detail}).`) as Error & { code?: string };
  if (result.status === 413) {
    err.code = 'client/payload-too-large';
  } else if (result.timedOut || result.status === 504 || result.status === 408) {
    err.code = 'deadline-exceeded';
  } else if (
    result.networkError ||
    result.status === 502 ||
    result.status === 503
  ) {
    err.code = 'unavailable';
  } else if (result.status === 401 || result.status === 403) {
    err.code = 'permission-denied';
  } else if (result.status === 400) {
    err.code = 'invalid-argument';
  } else {
    err.code = 'unknown';
  }
  return err;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 25_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function extractHttpErrorText(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return `HTTP ${res.status}`;
    if (text.startsWith('{')) {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return `HTTP ${res.status}: ${parsed.error.trim()}`;
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return `HTTP ${res.status}: ${parsed.message.trim()}`;
      }
    }
    if (text.startsWith('<')) {
      const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
      const stripped = (titleMatch?.[1] || text.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      return `HTTP ${res.status}: ${stripped.slice(0, 140) || 'Upstream HTML error'}`;
    }
    return `HTTP ${res.status}: ${text.slice(0, 160)}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function serverUpsertReport(
  reportId: string,
  payload: {
    data: Record<string, unknown>;
    merge?: boolean;
    unionPhotoIds?: string[];
    removePhotoIds?: string[];
    unionSharedWithEmails?: string[];
    removeSharedWithEmails?: string[];
    unionEditorEmails?: string[];
    removeEditorEmails?: string[];
    sessionId?: string;
    editorName?: string;
  }
): Promise<
  ServerRequestResult & { syncVersion?: number; updatedAt?: string }
> {
  await ensurePublicCloudSeedLoaded();
  const enriched = {
    ...payload,
    sessionId: payload.sessionId || CLIENT_SESSION_ID,
  };
  const mirrorRes = applyReportUpsertToMirror(reportId, enriched);

  if (serverCloudApiUnavailable) {
    realtimeSync.broadcastCrossTabMessage({
      type: 'report_delta',
      reportId,
      sessionId: enriched.sessionId,
      editorName:
        enriched.editorName ||
        String(mirrorRes.nextRecord.lastEditedByName ?? 'Inspector'),
      syncVersion: mirrorRes.syncVersion,
      updatedAt: mirrorRes.updatedAt,
      data: mirrorRes.nextRecord,
    });
    realtimeSync.broadcastCrossTabMessage({
      type: 'report_updated',
      reportId,
      syncVersion: mirrorRes.syncVersion,
      updatedAt: mirrorRes.updatedAt,
      data: mirrorRes.nextRecord,
    });
    notifyServerCloudListeners();
    return {
      ok: true,
      status: 200,
      syncVersion: mirrorRes.syncVersion,
      updatedAt: mirrorRes.updatedAt,
    };
  }

  const serializedBody = JSON.stringify(enriched);

  // Prefer instant WebSocket delta transport for lightweight patches when connected;
  // use HTTP POST directly for large payloads so WS never stalls waiting for an ack.
  if (realtimeSync.isConnected() && serializedBody.length < 200_000) {
    const ack = await realtimeSync.sendReportPatch(reportId, enriched);
    if (ack && ack.ok) {
      return {
        ok: true,
        status: 200,
        syncVersion: ack.syncVersion,
        updatedAt: ack.updatedAt,
      };
    }
  }

  const postOnce = async (): Promise<
    ServerRequestResult & { syncVersion?: number; updatedAt?: string }
  > => {
    try {
      const res = await fetchWithTimeout(
        `/api/cloud/reports/${encodeURIComponent(reportId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: serializedBody,
        },
        25_000
      );
      if (isStaticHostApiResponse(res)) {
        markServerCloudApiUnavailable();
        notifyServerCloudListeners();
        return {
          ok: true,
          status: 200,
          syncVersion: mirrorRes.syncVersion,
          updatedAt: mirrorRes.updatedAt,
        };
      }
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          syncVersion?: number;
          updatedAt?: string;
        } | null;
        if (!json || json.ok === false) {
          return {
            ok: false,
            status: res.status,
            error: json?.error || 'Unexpected response from report save endpoint',
          };
        }
        notifyServerCloudListeners();
        return {
          ok: true,
          status: res.status,
          syncVersion:
            typeof json.syncVersion === 'number' ? json.syncVersion : undefined,
          updatedAt:
            typeof json.updatedAt === 'string' ? json.updatedAt : undefined,
        };
      }
      return {
        ok: false,
        status: res.status,
        error: await extractHttpErrorText(res),
      };
    } catch (err) {
      const timedOut =
        err instanceof DOMException && err.name === 'AbortError';
      return {
        ok: false,
        timedOut,
        networkError: !timedOut,
        error: timedOut
          ? 'Request timed out after 25s'
          : err instanceof Error && err.message
            ? err.message
            : 'Network request failed',
      };
    }
  };

  let result = await postOnce();
  if (
    !result.ok &&
    !serverCloudApiUnavailable &&
    (result.networkError ||
      result.timedOut ||
      (typeof result.status === 'number' && result.status >= 500))
  ) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 600));
    result = await postOnce();
  }
  return result;
}

async function serverDeleteReport(reportId: string): Promise<boolean> {
  await ensurePublicCloudSeedLoaded();
  delete publicCloudSeedMirror.reports[reportId];
  delete publicCloudSeedMirror.photos[reportId];
  delete publicCloudSeedMirror.history[reportId];
  persistPublicCloudSeedMirror();

  if (serverCloudApiUnavailable) {
    realtimeSync.broadcastCrossTabMessage({
      type: 'report_deleted',
      reportId,
    });
    notifyServerCloudListeners();
    return true;
  }
  try {
    const res = await fetch(
      `/api/cloud/reports/${encodeURIComponent(reportId)}`,
      {
        method: 'DELETE',
      }
    );
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      notifyServerCloudListeners();
      return true;
    }
    if (res.ok) {
      notifyServerCloudListeners();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function serverUpsertPhotos(
  reportId: string,
  photos: Array<{ id: string; data: Record<string, unknown> }>,
  editorName?: string,
  reportMeta?: Record<string, unknown>
): Promise<ServerRequestResult> {
  if (photos.length === 0) return { ok: true, status: 200 };
  await ensurePublicCloudSeedLoaded();

  const nowIso = new Date().toISOString();
  if (!publicCloudSeedMirror.photos[reportId]) {
    publicCloudSeedMirror.photos[reportId] = {};
  }
  const upsertedForBroadcast: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const item of photos) {
    if (!item || !item.id || !item.data) continue;
    const prev = publicCloudSeedMirror.photos[reportId][item.id] ?? {};
    const merged: Record<string, unknown> = {
      ...prev,
      ...item.data,
      createdAt: prev.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    publicCloudSeedMirror.photos[reportId][item.id] = merged;
    upsertedForBroadcast.push({ id: item.id, data: merged });

    if (typeof merged.dataUrl === 'string' && merged.dataUrl.length > 0) {
      publicCloudSeedMirror.vaultPhotos[item.id] = {
        reportId,
        data: { ...merged, reportId },
      };
    } else if (publicCloudSeedMirror.vaultPhotos[item.id]) {
      publicCloudSeedMirror.vaultPhotos[item.id] = {
        reportId: publicCloudSeedMirror.vaultPhotos[item.id].reportId || reportId,
        data: {
          ...publicCloudSeedMirror.vaultPhotos[item.id].data,
          ...item.data,
          updatedAt: nowIso,
        },
      };
    }
  }

  const allPhotoIds = Object.keys(publicCloudSeedMirror.photos[reportId]);
  const existingReport = publicCloudSeedMirror.reports[reportId];
  if (existingReport) {
    const existingStats =
      existingReport.stats &&
      typeof existingReport.stats === 'object' &&
      !Array.isArray(existingReport.stats)
        ? (existingReport.stats as Record<string, unknown>)
        : {};
    existingReport.photoIds = allPhotoIds;
    existingReport.stats = {
      ...existingStats,
      photoCount: allPhotoIds.length,
    };
    existingReport.updatedAt = nowIso;
  } else if (reportMeta && typeof reportMeta === 'object') {
    publicCloudSeedMirror.reports[reportId] = {
      ...reportMeta,
      photoIds: allPhotoIds,
      stats: {
        answered: 0,
        yes: 0,
        no: 0,
        na: 0,
        photoCount: allPhotoIds.length,
      },
      syncVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }
  persistPublicCloudSeedMirror();

  if (serverCloudApiUnavailable) {
    realtimeSync.broadcastCrossTabMessage({
      type: 'photos_updated',
      reportId,
      action: 'upsert',
      sessionId: CLIENT_SESSION_ID,
      editorName: editorName || resolveCurrentAccountActorName(),
      updatedAt: nowIso,
      photoIds: allPhotoIds,
      addedPhotos: upsertedForBroadcast,
    });
    notifyServerCloudListeners();
    return { ok: true, status: 200 };
  }

  const hasImageData = photos.some(
    (p) => typeof p.data?.dataUrl === 'string' && p.data.dataUrl.length > 0
  );
  // Send 1 full photo per HTTP request so mobile connections & proxies never trip body limits
  const CHUNK_SIZE = hasImageData ? 1 : 25;

  const postChunk = async (
    chunk: Array<{ id: string; data: Record<string, unknown> }>
  ): Promise<ServerRequestResult> => {
    try {
      const res = await fetchWithTimeout(
        `/api/cloud/reports/${encodeURIComponent(reportId)}/photos`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            photos: chunk,
            sessionId: CLIENT_SESSION_ID,
            editorName: editorName || resolveCurrentAccountActorName(),
            ...(reportMeta ? { reportMeta } : {}),
          }),
        },
        25_000
      );
      if (isStaticHostApiResponse(res)) {
        markServerCloudApiUnavailable();
        notifyServerCloudListeners();
        return { ok: true, status: 200 };
      }
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!json || json.ok === false) {
          return {
            ok: false,
            status: res.status,
            error: json?.error || 'Unexpected response from photo upload endpoint',
          };
        }
        return { ok: true, status: res.status };
      }
      return {
        ok: false,
        status: res.status,
        error: await extractHttpErrorText(res),
      };
    } catch (err) {
      const timedOut =
        err instanceof DOMException && err.name === 'AbortError';
      return {
        ok: false,
        timedOut,
        networkError: !timedOut,
        error: timedOut
          ? 'Photo upload timed out after 25s'
          : err instanceof Error && err.message
            ? err.message
            : 'Network request failed',
      };
    }
  };

  for (let i = 0; i < photos.length; i += CHUNK_SIZE) {
    const chunk = photos.slice(i, i + CHUNK_SIZE);
    let chunkRes = await postChunk(chunk);
    if (
      !chunkRes.ok &&
      !serverCloudApiUnavailable &&
      (chunkRes.networkError ||
        chunkRes.timedOut ||
        (typeof chunkRes.status === 'number' && chunkRes.status >= 500))
    ) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 600));
      chunkRes = await postChunk(chunk);
    }
    if (!chunkRes.ok) {
      return chunkRes;
    }
  }

  notifyServerCloudListeners();
  return { ok: true, status: 200 };
}

async function serverDeletePhotos(
  reportId: string,
  photoIds: string[],
  deleteFromVault = false,
  editorName?: string
): Promise<boolean> {
  if (photoIds.length === 0) return true;
  await ensurePublicCloudSeedLoaded();

  const bucket = publicCloudSeedMirror.photos[reportId];
  if (bucket) {
    for (const pid of photoIds) {
      delete bucket[pid];
    }
  }
  if (deleteFromVault) {
    for (const pid of photoIds) {
      delete publicCloudSeedMirror.vaultPhotos[pid];
    }
  }
  const remainingPhotoIds = Object.keys(publicCloudSeedMirror.photos[reportId] ?? {});
  const existingReport = publicCloudSeedMirror.reports[reportId];
  if (existingReport) {
    existingReport.photoIds = remainingPhotoIds;
    const existingStats =
      existingReport.stats &&
      typeof existingReport.stats === 'object' &&
      !Array.isArray(existingReport.stats)
        ? (existingReport.stats as Record<string, unknown>)
        : {};
    existingReport.stats = {
      ...existingStats,
      photoCount: remainingPhotoIds.length,
    };
  }
  persistPublicCloudSeedMirror();

  if (serverCloudApiUnavailable) {
    realtimeSync.broadcastCrossTabMessage({
      type: 'photos_updated',
      reportId,
      action: 'delete',
      sessionId: CLIENT_SESSION_ID,
      editorName: editorName || resolveCurrentAccountActorName(),
      updatedAt: new Date().toISOString(),
      photoIds: remainingPhotoIds,
      deletedPhotoIds: photoIds,
    });
    notifyServerCloudListeners();
    return true;
  }
  try {
    const res = await fetch(
      `/api/cloud/reports/${encodeURIComponent(reportId)}/photos`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          photoIds,
          deleteFromVault,
          sessionId: CLIENT_SESSION_ID,
          editorName: editorName || resolveCurrentAccountActorName(),
        }),
      }
    );
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      notifyServerCloudListeners();
      return true;
    }
    if (res.ok) {
      if (deleteFromVault) {
        await serverDeleteVaultPhotos(photoIds);
      }
      notifyServerCloudListeners();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function serverFetchVaultPhotos(): Promise<
  Array<{ id: string; reportId: string; data: Record<string, unknown> }>
> {
  await ensurePublicCloudSeedLoaded();
  const getMirrorVaultList = () =>
    Object.entries(publicCloudSeedMirror.vaultPhotos).map(([id, v]) => ({
      id,
      reportId: v.reportId,
      data: v.data,
    }));

  if (serverCloudApiUnavailable) return getMirrorVaultList();
  try {
    const res = await fetch('/api/cloud/vault-photos');
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return getMirrorVaultList();
    }
    if (!res.ok) return getMirrorVaultList();
    const json = (await res.json()) as {
      photos?: Array<{
        id: string;
        reportId: string;
        data: Record<string, unknown>;
      }>;
    };
    const list = Array.isArray(json.photos) ? json.photos : [];
    for (const item of list) {
      if (item && item.id && item.data) {
        publicCloudSeedMirror.vaultPhotos[item.id] = {
          reportId: item.reportId,
          data: item.data,
        };
      }
    }
    return getMirrorVaultList();
  } catch {
    return getMirrorVaultList();
  }
}

async function serverDeleteVaultPhotos(photoIds: string[]): Promise<boolean> {
  if (photoIds.length === 0) return true;
  await ensurePublicCloudSeedLoaded();
  for (const pid of photoIds) {
    delete publicCloudSeedMirror.vaultPhotos[pid];
  }
  persistPublicCloudSeedMirror();
  if (serverCloudApiUnavailable) return true;
  try {
    const res = await fetch('/api/cloud/vault-photos', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoIds }),
    });
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return true;
    }
    return res.ok;
  } catch {
    return false;
  }
}

async function serverFetchPhotosForReports(
  reportIds: string[]
): Promise<
  Array<{ id: string; reportId: string; data: Record<string, unknown> }>
> {
  await ensurePublicCloudSeedLoaded();
  const getMirrorPhotos = () => {
    const result: Array<{
      id: string;
      reportId: string;
      data: Record<string, unknown>;
    }> = [];
    for (const rId of reportIds) {
      const bucket = publicCloudSeedMirror.photos[rId] ?? {};
      for (const [pId, pData] of Object.entries(bucket)) {
        result.push({ id: pId, reportId: rId, data: pData });
      }
    }
    return result;
  };

  if (serverCloudApiUnavailable) return getMirrorPhotos();
  try {
    const queryStr = reportIds.map(encodeURIComponent).join(',');
    const res = await fetch(`/api/cloud/photos?reportIds=${queryStr}`);
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return getMirrorPhotos();
    }
    if (!res.ok) return getMirrorPhotos();
    const json = (await res.json()) as {
      photos?: Array<{
        id: string;
        reportId: string;
        data: Record<string, unknown>;
      }>;
    };
    const list = Array.isArray(json.photos) ? json.photos : [];
    for (const item of list) {
      if (item && item.id && item.reportId && item.data) {
        if (!publicCloudSeedMirror.photos[item.reportId]) {
          publicCloudSeedMirror.photos[item.reportId] = {};
        }
        publicCloudSeedMirror.photos[item.reportId][item.id] = item.data;
      }
    }
    return getMirrorPhotos();
  } catch {
    return getMirrorPhotos();
  }
}

async function serverGetShareLink(
  shareId: string
): Promise<Record<string, unknown> | null> {
  await ensurePublicCloudSeedLoaded();
  if (serverCloudApiUnavailable) {
    return publicCloudSeedMirror.shareLinks[shareId] ?? null;
  }
  try {
    const res = await fetch(
      `/api/cloud/share-links/${encodeURIComponent(shareId)}`
    );
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return publicCloudSeedMirror.shareLinks[shareId] ?? null;
    }
    if (!res.ok) return publicCloudSeedMirror.shareLinks[shareId] ?? null;
    const json = (await res.json()) as {
      exists?: boolean;
      data?: Record<string, unknown> | null;
    };
    if (json.exists && json.data) {
      publicCloudSeedMirror.shareLinks[shareId] = json.data;
      return json.data;
    }
    return publicCloudSeedMirror.shareLinks[shareId] ?? null;
  } catch {
    return publicCloudSeedMirror.shareLinks[shareId] ?? null;
  }
}

async function serverUpsertShareLink(
  shareId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  await ensurePublicCloudSeedLoaded();
  publicCloudSeedMirror.shareLinks[shareId] = {
    ...(publicCloudSeedMirror.shareLinks[shareId] ?? {}),
    ...data,
    updatedAt: new Date().toISOString(),
  };
  persistPublicCloudSeedMirror();
  if (serverCloudApiUnavailable) return true;
  try {
    const res = await fetch(
      `/api/cloud/share-links/${encodeURIComponent(shareId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data }),
      }
    );
    if (isStaticHostApiResponse(res)) {
      markServerCloudApiUnavailable();
      return true;
    }
    return res.ok;
  } catch {
    return false;
  }
}

export function clearCloudReportCache(): void {
  ensuredReportIds.clear();
}

export function markReportEnsuredOnline(
  uid: string,
  reportId: string,
  ownerId?: string
): void {
  ensuredReportIds.set(`${uid}:${sanitizeId(reportId, 'insp')}`, ownerId || uid);
}

function isPermissionDeniedError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'permission-denied' ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

async function refreshAuthTokenSafely(): Promise<void> {
  try {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true);
    }
  } catch {
    // Ignore transient token refresh failures
  }
}

function withFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 25000,
  operationLabel = 'Database operation'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(
        `${operationLabel} timed out (deadline-exceeded). Please check your connection and retry.`
      ) as Error & { code?: string };
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function enqueueReportWrite<T>(
  reportId: string,
  task: () => Promise<T>
): Promise<T> {
  const prev = reportWriteQueues.get(reportId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => task());
  const tracked = next.finally(() => {
    if (reportWriteQueues.get(reportId) === tracked) {
      reportWriteQueues.delete(reportId);
    }
  });
  reportWriteQueues.set(reportId, tracked);
  return next;
}

function clampString(value: string | null | undefined, maxLen: number): string {
  const s = typeof value === 'string' ? value : '';
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampSyncVersion(val: number): number {
  if (!Number.isFinite(val) || val < 1) return 1;
  return Math.min(1000000, Math.floor(val));
}

function parseOptionalSequence(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 1) {
    return undefined;
  }
  return Math.min(99999, Math.floor(val));
}

export function sanitizeId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (VALID_ID_REGEX.test(cleaned)) return cleaned;
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function generateSecureShareId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let token = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      token += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 24; i++) {
      token += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }
  return `shr-${token}`;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmailAddress(raw: string): boolean {
  const normalized = normalizeEmail(raw);
  return (
    normalized.length >= 3 &&
    normalized.length <= 254 &&
    SIMPLE_EMAIL_REGEX.test(normalized)
  );
}

function sanitizeEmailList(list: string[]): string[] {
  const unique = new Set<string>();
  for (const raw of list) {
    const email = normalizeEmail(raw);
    if (isValidEmailAddress(email)) {
      unique.add(email);
    }
    if (unique.size >= MAX_COLLABORATORS) break;
  }
  return Array.from(unique);
}

function sanitizePhotoIdList(ids: string[]): string[] {
  const unique = new Set<string>();
  for (const raw of ids) {
    if (typeof raw === 'string' && VALID_ID_REGEX.test(raw)) {
      unique.add(raw);
    }
    if (unique.size >= MAX_PHOTO_IDS) break;
  }
  return Array.from(unique);
}

function collectReportPhotoIds(report: InspectionReport): string[] {
  const ids: string[] = [];
  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = report.responses[item.number];
    if (!r) continue;
    for (const ph of r.photos) {
      ids.push(sanitizeId(ph.id, 'ph'));
    }
  }
  return sanitizePhotoIdList(ids);
}

function collectSyncedReportPhotoIds(report: InspectionReport): string[] {
  const ids: string[] = [];
  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = report.responses[item.number];
    if (!r) continue;
    for (const ph of r.photos) {
      if (ph.uploadState === 'synced') {
        ids.push(sanitizeId(ph.id, 'ph'));
      }
    }
  }
  return sanitizePhotoIdList(ids);
}

function sanitizeComplied(val: unknown): ComplianceStatus {
  if (val === 'Yes' || val === 'No' || val === 'N/A') return val;
  return '';
}

function sanitizeShareRole(val: unknown): ShareLinkRole {
  if (val === 'viewer' || val === 'editor') return val;
  return 'none';
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function computeStats(report: InspectionReport, overridePhotoCount?: number) {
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

  return {
    answered: Math.max(0, Math.min(TOTAL_ITEMS_COUNT, Math.trunc(answered))),
    yes: Math.max(0, Math.min(TOTAL_ITEMS_COUNT, Math.trunc(yes))),
    no: Math.max(0, Math.min(TOTAL_ITEMS_COUNT, Math.trunc(no))),
    na: Math.max(0, Math.min(TOTAL_ITEMS_COUNT, Math.trunc(na))),
    photoCount: Math.max(
      0,
      Math.min(500, Math.trunc(overridePhotoCount ?? photoCount))
    ),
  };
}

function buildSingleResponsePayload(r: ItemResponse) {
  return {
    complied: sanitizeComplied(r.complied),
    deviation: clampString(r.deviation, 2000),
    correctiveAction: clampString(r.correctiveAction, 2000),
  };
}

function buildReportResponsesPayload(report: InspectionReport) {
  const map: Record<
    string,
    { complied: ComplianceStatus; deviation: string; correctiveAction: string }
  > = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = report.responses[item.number] ?? createEmptyResponse();
    map[String(item.number)] = buildSingleResponsePayload(r);
  }
  return map;
}

async function buildSingleSignOffPayloadAsync(
  entry: InspectionReport['signOffs']['performedBy'] | undefined
) {
  const safeSignature = await ensureSafeSignatureDataUrl(
    entry?.signatureDataUrl ?? null
  );
  return {
    printedName: clampString(entry?.printedName ?? '', 160),
    date: clampString(entry?.date ?? '', 20),
    signatureDataUrl: safeSignature,
  };
}

async function buildSignOffsPayloadAsync(report: InspectionReport) {
  const [performedBy, acknowledgedBy, notedBy, reviewedBy, approvedBy] =
    await Promise.all([
      buildSingleSignOffPayloadAsync(report.signOffs.performedBy),
      buildSingleSignOffPayloadAsync(report.signOffs.acknowledgedBy),
      buildSingleSignOffPayloadAsync(report.signOffs.notedBy),
      buildSingleSignOffPayloadAsync(report.signOffs.reviewedBy),
      buildSingleSignOffPayloadAsync(report.signOffs.approvedBy),
    ]);
  return { performedBy, acknowledgedBy, notedBy, reviewedBy, approvedBy };
}

async function buildCommonReportFieldsAsync(
  report: InspectionReport,
  overridePhotoCount?: number
) {
  return {
    documentationNo: clampString(
      report.meta.documentationNo || FORM_DOCUMENTATION_NO,
      40
    ),
    revisionNo: clampString(report.meta.revisionNo || FORM_REVISION_NO, 20),
    dateOfInspection: clampString(report.meta.dateOfInspection, 20),
    storeLocation: clampString(report.meta.storeLocation, 200),
    reportSequence: normalizeReportSequence(report.meta.reportSequence),
    timeOfInspection: clampString(report.meta.timeOfInspection, 20),
    timeOfInspectionEnded: clampString(report.meta.timeOfInspectionEnded ?? '', 20),
    inspectedBy: clampString(report.meta.inspectedBy, 160),
    responses: buildReportResponsesPayload(report),
    signOffs: await buildSignOffsPayloadAsync(report),
    stats: computeStats(report, overridePhotoCount),
  };
}

function resolveAccessRole(
  ownerId: string,
  _sharedWithEmails: string[],
  _editorEmails: string[],
  uid: string,
  _userEmail?: string | null
): ReportAccessRole {
  if (!ownerId || ownerId === uid) return 'owner';
  return 'editor';
}

function mapDocToSummary(
  id: string,
  d: Record<string, unknown>,
  uid: string,
  userEmail?: string | null
): CloudReportSummary {
  const ownerId = String(d.ownerId ?? uid);
  const sharedWithEmails = Array.isArray(d.sharedWithEmails)
    ? sanitizeEmailList(d.sharedWithEmails.map(String))
    : [];
  const editorEmails = Array.isArray(d.editorEmails)
    ? sanitizeEmailList(d.editorEmails.map(String))
    : [];
  const photoIds = Array.isArray(d.photoIds)
    ? sanitizePhotoIdList(d.photoIds.map(String))
    : [];
  const statsRaw = (d.stats ?? {}) as Record<string, unknown>;

  return {
    id,
    ownerId,
    ownerName: String(d.ownerName ?? d.inspectedBy ?? 'Inspector'),
    accessRole: resolveAccessRole(
      ownerId,
      sharedWithEmails,
      editorEmails,
      uid,
      userEmail
    ),
    documentationNo: String(d.documentationNo ?? FORM_DOCUMENTATION_NO),
    revisionNo: String(d.revisionNo ?? FORM_REVISION_NO),
    dateOfInspection: String(d.dateOfInspection ?? ''),
    storeLocation: String(d.storeLocation ?? ''),
    reportSequence: parseOptionalSequence(d.reportSequence),
    timeOfInspection: String(d.timeOfInspection ?? ''),
    timeOfInspectionEnded: String(d.timeOfInspectionEnded ?? ''),
    inspectedBy: String(d.inspectedBy ?? ''),
    stats: {
      answered: Number(statsRaw.answered ?? 0),
      yes: Number(statsRaw.yes ?? 0),
      no: Number(statsRaw.no ?? 0),
      na: Number(statsRaw.na ?? 0),
      photoCount: Number(statsRaw.photoCount ?? 0),
    },
    photoIds,
    sharedWithEmails,
    editorEmails,
    activeShareLinkId:
      typeof d.activeShareLinkId === 'string' && d.activeShareLinkId
        ? d.activeShareLinkId
        : null,
    activeShareRole: sanitizeShareRole(d.activeShareRole),
    syncVersion: clampSyncVersion(Number(d.syncVersion ?? 1)),
    lastEditedByUid: String(d.lastEditedByUid ?? ownerId),
    lastEditedByName: String(d.lastEditedByName ?? d.ownerName ?? d.inspectedBy ?? ''),
    createdAtIso: toIsoString(d.createdAt ?? d.updatedAt),
    updatedAtIso: toIsoString(d.updatedAt ?? d.createdAt),
  };
}

function mapDocToCollaboration(
  d: Record<string, unknown>,
  uid: string,
  userEmail?: string | null
): ReportCollaborationInfo {
  const ownerId = String(d.ownerId ?? uid);
  const sharedWithEmails = Array.isArray(d.sharedWithEmails)
    ? sanitizeEmailList(d.sharedWithEmails.map(String))
    : [];
  const editorEmails = Array.isArray(d.editorEmails)
    ? sanitizeEmailList(d.editorEmails.map(String))
    : [];
  const photoIds = Array.isArray(d.photoIds)
    ? sanitizePhotoIdList(d.photoIds.map(String))
    : [];
  return {
    ownerId,
    ownerName: String(d.ownerName ?? d.inspectedBy ?? 'Inspector'),
    accessRole: resolveAccessRole(
      ownerId,
      sharedWithEmails,
      editorEmails,
      uid,
      userEmail
    ),
    sharedWithEmails,
    editorEmails,
    activeShareLinkId:
      typeof d.activeShareLinkId === 'string' && d.activeShareLinkId
        ? d.activeShareLinkId
        : null,
    activeShareRole: sanitizeShareRole(d.activeShareRole),
    syncVersion: clampSyncVersion(Number(d.syncVersion ?? 1)),
    lastEditedByUid: String(d.lastEditedByUid ?? ownerId),
    lastEditedByName: String(d.lastEditedByName ?? d.ownerName ?? ''),
    photoIds,
  };
}

/**
 * Subscribe in real time to all inspection reports in the database.
 * Transparently merges and fails over to `/api/cloud/reports` if Firestore quota is exhausted.
 */
export function subscribeToUserReports(
  uid: string,
  userEmail: string | null | undefined,
  onChange: (reports: CloudReportSummary[]) => void,
  onError?: (err: Error) => void
): () => void {
  let cancelled = false;
  let firestoreDocs = new Map<string, CloudReportSummary>();
  let serverDocs = new Map<string, CloudReportSummary>();
  let unsubFirestore: (() => void) | null = null;

  const emitMerged = () => {
    if (cancelled) return;
    const combined = new Map<string, CloudReportSummary>();
    for (const [id, item] of firestoreDocs.entries()) {
      combined.set(id, item);
    }
    for (const [id, sItem] of serverDocs.entries()) {
      const existing = combined.get(id);
      if (!existing || sItem.updatedAtIso >= existing.updatedAtIso) {
        combined.set(id, sItem);
      }
    }
    const list = Array.from(combined.values());
    list.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
    onChange(list);
  };

  const refreshFromServer = async () => {
    if (cancelled) return;
    const rawList = await serverFetchAllReports();
    if (cancelled) return;
    const nextServer = new Map<string, CloudReportSummary>();
    for (const entry of rawList) {
      if (!entry || !entry.id || !entry.data) continue;
      nextServer.set(
        entry.id,
        mapDocToSummary(entry.id, entry.data, uid, userEmail)
      );
    }
    serverDocs = nextServer;
    emitMerged();
  };

  const serverListener = () => {
    void refreshFromServer();
  };
  serverCloudListeners.add(serverListener);
  ensureServerCloudEventStream();
  void refreshFromServer();

  // Instant WebSocket library updates (no waiting for poll interval!)
  const unsubWsLibrary = realtimeSync.subscribeLibraryEvents((ev) => {
    if (cancelled) return;
    if (ev.type === 'report_updated' && ev.reportId && ev.data) {
      const nextServer = new Map(serverDocs);
      nextServer.set(
        ev.reportId,
        mapDocToSummary(ev.reportId, ev.data, uid, userEmail)
      );
      serverDocs = nextServer;
      emitMerged();
      return;
    }
    if (ev.type === 'report_deleted' && ev.reportId) {
      const nextServer = new Map(serverDocs);
      nextServer.delete(ev.reportId);
      serverDocs = nextServer;
      const nextFs = new Map(firestoreDocs);
      nextFs.delete(ev.reportId);
      firestoreDocs = nextFs;
      emitMerged();
      return;
    }
    void refreshFromServer();
  });

  const unsubWsReconnect = realtimeSync.subscribeReconnect(() => {
    if (!cancelled) void refreshFromServer();
  });

  // Fallback reconciliation only when WebSocket is disconnected
  const pollInterval = setInterval(() => {
    if (!realtimeSync.isConnected()) {
      void refreshFromServer();
    }
  }, 12000);

  if (!firestoreReadQuotaExhausted) {
    const path = 'reports';
    const colQuery = query(collection(db, path), limit(100));
    unsubFirestore = onSnapshot(
      colQuery,
      (snapshot) => {
        if (cancelled) return;
        const nextFs = new Map<string, CloudReportSummary>();
        for (const docSnap of snapshot.docs) {
          const raw = docSnap.data() as Record<string, unknown>;
          publicCloudSeedMirror.reports[docSnap.id] = raw;
          nextFs.set(
            docSnap.id,
            mapDocToSummary(
              docSnap.id,
              raw,
              uid,
              userEmail
            )
          );
        }
        firestoreDocs = nextFs;
        emitMerged();
      },
      (error) => {
        if (unsubFirestore) {
          try {
            unsubFirestore();
          } catch {
            // ignore
          }
          unsubFirestore = null;
        }
        if (isQuotaExceededError(error)) {
          markFirestoreReadQuotaExhausted();
          void refreshFromServer();
          return;
        }
        void refreshFromServer();
        console.warn('[CloudReports] Firestore listener fallback active:', error);
        if (onError && !isQuotaExceededError(error)) {
          // Do not surface quota errors since server cloud store handles sync seamlessly
        }
      }
    );
  }

  return () => {
    cancelled = true;
    clearInterval(pollInterval);
    unsubWsLibrary();
    unsubWsReconnect();
    serverCloudListeners.delete(serverListener);
    if (unsubFirestore) {
      try {
        unsubFirestore();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Subscribe in real time to all inspection reports shared WITH the signed-in user.
 */
export function subscribeToSharedReports(
  uid: string,
  userEmail: string,
  onChange: (reports: CloudReportSummary[]) => void,
  _onError?: (err: Error) => void
): () => void {
  const lowerEmail = normalizeEmail(userEmail);
  if (!isValidEmailAddress(lowerEmail)) {
    onChange([]);
    return () => {};
  }

  let cancelled = false;
  let firestoreDocs = new Map<string, CloudReportSummary>();
  let serverDocs = new Map<string, CloudReportSummary>();
  let unsubFirestore: (() => void) | null = null;

  const emitMerged = () => {
    if (cancelled) return;
    const combined = new Map<string, CloudReportSummary>();
    for (const [id, item] of firestoreDocs.entries()) {
      combined.set(id, item);
    }
    for (const [id, sItem] of serverDocs.entries()) {
      const existing = combined.get(id);
      if (!existing || sItem.updatedAtIso >= existing.updatedAtIso) {
        combined.set(id, sItem);
      }
    }
    const list = Array.from(combined.values()).filter((r) => r.ownerId !== uid);
    list.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
    onChange(list);
  };

  const refreshFromServer = async () => {
    if (cancelled) return;
    const rawList = await serverFetchAllReports();
    if (cancelled) return;
    const nextServer = new Map<string, CloudReportSummary>();
    for (const entry of rawList) {
      if (!entry || !entry.id || !entry.data) continue;
      const summary = mapDocToSummary(entry.id, entry.data, uid, lowerEmail);
      if (
        summary.ownerId !== uid &&
        summary.sharedWithEmails.includes(lowerEmail)
      ) {
        nextServer.set(entry.id, summary);
      }
    }
    serverDocs = nextServer;
    emitMerged();
  };

  const serverListener = () => {
    void refreshFromServer();
  };
  serverCloudListeners.add(serverListener);
  void refreshFromServer();

  if (!firestoreReadQuotaExhausted) {
    const path = 'reports';
    const q = query(
      collection(db, path),
      where('sharedWithEmails', 'array-contains', lowerEmail),
      limit(100)
    );

    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (cancelled) return;
        const nextFs = new Map<string, CloudReportSummary>();
        for (const docSnap of snapshot.docs) {
          const summary = mapDocToSummary(
            docSnap.id,
            docSnap.data() as Record<string, unknown>,
            uid,
            lowerEmail
          );
          if (summary.ownerId !== uid) {
            nextFs.set(docSnap.id, summary);
          }
        }
        firestoreDocs = nextFs;
        emitMerged();
      },
      (error) => {
        if (unsubFirestore) {
          try {
            unsubFirestore();
          } catch {
            // ignore
          }
          unsubFirestore = null;
        }
        if (isQuotaExceededError(error)) {
          markFirestoreReadQuotaExhausted();
        }
        void refreshFromServer();
      }
    );
  }

  return () => {
    cancelled = true;
    serverCloudListeners.delete(serverListener);
    if (unsubFirestore) {
      try {
        unsubFirestore();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Real-time listener on the currently open cloud report for live multi-device / collaborator sync
 * and optimistic conflict detection.
 */
export function subscribeToActiveReport(
  reportId: string,
  uid: string,
  userEmail: string | null | undefined,
  onUpdate: (payload: {
    summary: CloudReportSummary;
    collaboration: ReportCollaborationInfo;
    rawData: Record<string, unknown>;
    hasPendingWrites: boolean;
  }) => void,
  onMissing?: () => void
): () => void {
  const safeReportId = sanitizeId(reportId, 'insp');
  let cancelled = false;
  let unsubFirestore: (() => void) | null = null;
  let unsubFirestorePhotos: (() => void) | null = null;

  const refreshFromServer = async () => {
    if (cancelled) return;
    const res = await serverFetchSingleReport(safeReportId);
    if (cancelled || !res.exists || !res.data) return;
    const summary = mapDocToSummary(safeReportId, res.data, uid, userEmail);
    const collaboration = mapDocToCollaboration(res.data, uid, userEmail);
    ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);
    onUpdate({
      summary,
      collaboration,
      rawData: res.data,
      hasPendingWrites: false,
    });
  };

  const serverListener = () => {
    if (!realtimeSync.isConnected()) {
      void refreshFromServer();
    }
  };
  serverCloudListeners.add(serverListener);
  ensureServerCloudEventStream();
  void refreshFromServer();

  // Instant WebSocket delta and state sync for the active report
  const unsubWsDelta = realtimeSync.subscribeReportDelta((ev) => {
    if (cancelled || ev.reportId !== safeReportId) return;
    const rawWithEditor: Record<string, unknown> = {
      ...ev.data,
      lastEditedByName:
        (typeof ev.editorName === 'string' && ev.editorName.trim()) ||
        ev.data.lastEditedByName,
      lastEditedBySessionId:
        (typeof ev.sessionId === 'string' && ev.sessionId.trim()) ||
        ev.data.lastEditedBySessionId,
    };
    const summary = mapDocToSummary(safeReportId, rawWithEditor, uid, userEmail);
    const collaboration = mapDocToCollaboration(rawWithEditor, uid, userEmail);
    ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);
    onUpdate({
      summary,
      collaboration,
      rawData: rawWithEditor,
      hasPendingWrites: false,
    });
  });

  const unsubWsState = realtimeSync.subscribeReportState((ev) => {
    if (cancelled || ev.reportId !== safeReportId) return;
    if (!ev.exists || !ev.data) return;
    const summary = mapDocToSummary(safeReportId, ev.data, uid, userEmail);
    const collaboration = mapDocToCollaboration(ev.data, uid, userEmail);
    ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);
    onUpdate({
      summary,
      collaboration,
      rawData: ev.data,
      hasPendingWrites: false,
    });
  });

  // Fallback poll only when WebSocket is disconnected and server API is available
  const activePollInterval = setInterval(() => {
    if (!realtimeSync.isConnected() && !serverCloudApiUnavailable) {
      void refreshFromServer();
    }
  }, 10000);

  if (firestoreReadQuotaExhausted) {
    void refreshFromServer();
  } else {
    const reportRef = doc(db, 'reports', safeReportId);
    unsubFirestore = onSnapshot(
      reportRef,
      (snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          void serverFetchSingleReport(safeReportId).then((res) => {
            if (cancelled) return;
            if (res.exists && res.data) {
              const summary = mapDocToSummary(
                safeReportId,
                res.data,
                uid,
                userEmail
              );
              const collaboration = mapDocToCollaboration(
                res.data,
                uid,
                userEmail
              );
              ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);
              onUpdate({
                summary,
                collaboration,
                rawData: res.data,
                hasPendingWrites: false,
              });
            } else {
              onMissing?.();
            }
          });
          return;
        }
        const rawData = snap.data() as Record<string, unknown>;
        publicCloudSeedMirror.reports[snap.id] = rawData;
        const summary = mapDocToSummary(snap.id, rawData, uid, userEmail);
        const collaboration = mapDocToCollaboration(rawData, uid, userEmail);
        ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);
        onUpdate({
          summary,
          collaboration,
          rawData,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        });
      },
      (error) => {
        if (unsubFirestore) {
          try {
            unsubFirestore();
          } catch {
            // ignore
          }
          unsubFirestore = null;
        }
        if (isQuotaExceededError(error)) {
          markFirestoreReadQuotaExhausted();
        }
        void refreshFromServer();
      }
    );

    // Real-time Firestore photo subcollection streaming so photo uploads, caption edits,
    // and deletions broadcast live across tabs/devices even on static hosts (GitHub Pages)
    let isInitialPhotoSnapshot = true;
    const photosColQuery = query(
      collection(db, 'reports', safeReportId, 'photos'),
      limit(100)
    );
    unsubFirestorePhotos = onSnapshot(
      photosColQuery,
      (photoSnap) => {
        if (cancelled) return;
        const changes = photoSnap.docChanges();
        if (changes.length === 0) {
          isInitialPhotoSnapshot = false;
          return;
        }

        const isInitial = isInitialPhotoSnapshot;
        isInitialPhotoSnapshot = false;

        const allPhotoIds = photoSnap.docs.map((d) => d.id);
        const addedOrModified: Array<{ id: string; data: Record<string, unknown> }> = [];
        const deletedIds: string[] = [];
        let remoteSessionId = isInitial ? 'initial-hydrate' : '';
        let remoteEditorName = 'Inspector';

        for (const change of changes) {
          if (change.doc.metadata.hasPendingWrites) continue;
          const pData = change.doc.data() as Record<string, unknown>;
          const docSession =
            typeof pData.lastEditedBySessionId === 'string'
              ? pData.lastEditedBySessionId
              : '';
          const docEditor =
            typeof pData.lastEditedByName === 'string' && pData.lastEditedByName.trim()
              ? pData.lastEditedByName
              : '';

          if (!isInitial && docSession === CLIENT_SESSION_ID) {
            continue;
          }

          if (docSession && !isInitial) {
            remoteSessionId = docSession;
          }
          if (docEditor) {
            remoteEditorName = docEditor;
          }

          if (change.type === 'added' || change.type === 'modified') {
            addedOrModified.push({
              id: change.doc.id,
              data: pData,
            });
          } else if (change.type === 'removed') {
            deletedIds.push(change.doc.id);
          }
        }

        if (addedOrModified.length > 0) {
          realtimeSync.emitPhotosUpdated({
            reportId: safeReportId,
            action: 'upsert',
            sessionId: remoteSessionId,
            editorName: remoteEditorName,
            updatedAt: new Date().toISOString(),
            photoIds: allPhotoIds,
            addedPhotos: addedOrModified,
          });
        }

        if (deletedIds.length > 0) {
          realtimeSync.emitPhotosUpdated({
            reportId: safeReportId,
            action: 'delete',
            sessionId: remoteSessionId,
            editorName: remoteEditorName,
            updatedAt: new Date().toISOString(),
            photoIds: allPhotoIds,
            deletedPhotoIds: deletedIds,
          });
        }
      },
      (error) => {
        if (unsubFirestorePhotos) {
          try {
            unsubFirestorePhotos();
          } catch {
            // ignore
          }
          unsubFirestorePhotos = null;
        }
        if (isQuotaExceededError(error)) {
          markFirestoreReadQuotaExhausted();
        }
      }
    );
  }

  return () => {
    cancelled = true;
    clearInterval(activePollInterval);
    unsubWsDelta();
    unsubWsState();
    serverCloudListeners.delete(serverListener);
    if (unsubFirestore) {
      try {
        unsubFirestore();
      } catch {
        // ignore
      }
    }
    if (unsubFirestorePhotos) {
      try {
        unsubFirestorePhotos();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Immediately uploads a single photo proof to Firestore (and mirrors/fails over to `/api/cloud/*`
 * if Firestore's daily quota is exhausted).
 */
export function uploadSinglePhotoImmediatelyOnline(
  uid: string,
  report: InspectionReport,
  itemNumber: number,
  photo: PhotoProof,
  options?: {
    reportOwnerId?: string;
    actorName?: string;
  }
): Promise<{
  reportId: string;
  photoId: string;
  safeDataUrl: string;
  storedRecord: StoredPhotoRecord;
}> {
  const safeReportId = sanitizeId(report.id, 'insp');
  const expectedOwnerId = options?.reportOwnerId || uid;
  const actorName = clampString(
    options?.actorName || resolveCurrentAccountActorName(),
    160
  );

  return enqueueReportWrite(safeReportId, async () => {
    const startMs = Date.now();
    const safeItemNumber = Math.min(
      TOTAL_ITEMS_COUNT,
      Math.max(1, Math.trunc(Number(itemNumber) || 1))
    );
    const safeDataUrl = await ensureSafePhotoDataUrl(photo.dataUrl, { hd: true });
    if (!safeDataUrl || safeDataUrl.length > MAX_FIRESTORE_PHOTO_DATAURL_CHARS) {
      console.error('[PhotoUpload] Payload rejected before write', {
        reportId: safeReportId,
        photoId: photo.id,
        itemNumber: safeItemNumber,
        payloadChars: safeDataUrl?.length ?? 0,
      });
      throw new Error('Photo exceeds the maximum 920 KB HD storage limit.');
    }

    let sectionCode = 'A';
    let sectionTitle = '';
    let itemText = '';
    for (const sec of CHECKLIST_SECTIONS) {
      const found = sec.items.find((it) => it.number === safeItemNumber);
      if (found) {
        sectionCode = sec.code;
        sectionTitle = sec.title;
        itemText = found.text;
        break;
      }
    }

    const activeReportId = safeReportId;
    const cacheKey = `${uid}:${activeReportId}`;
    const resolvedOwnerId = ensuredReportIds.get(cacheKey) || expectedOwnerId;
    const safePhotoId = sanitizeId(photo.id, 'ph');

    const syncedIds = sanitizePhotoIdList([
      ...collectSyncedReportPhotoIds(report),
      safePhotoId,
    ]);

    const lightweightReportMeta: Record<string, unknown> = {
      ownerId: resolvedOwnerId,
      ownerName: actorName,
      documentationNo: clampString(
        report.meta.documentationNo || FORM_DOCUMENTATION_NO,
        40
      ),
      revisionNo: clampString(report.meta.revisionNo || FORM_REVISION_NO, 20),
      dateOfInspection: clampString(report.meta.dateOfInspection, 20),
      storeLocation: clampString(report.meta.storeLocation, 200),
      reportSequence: normalizeReportSequence(report.meta.reportSequence),
      timeOfInspection: clampString(report.meta.timeOfInspection, 20),
      timeOfInspectionEnded: clampString(
        report.meta.timeOfInspectionEnded ?? '',
        20
      ),
      inspectedBy: clampString(report.meta.inspectedBy, 160),
    };

    // Ensure parent report exists (never let heavy parent payloads block uploading the photo itself)
    if (!ensuredReportIds.has(cacheKey)) {
      const reportPath = `reports/${activeReportId}`;
      const targetRef = doc(db, 'reports', activeReportId);
      const initialFields = await buildCommonReportFieldsAsync(
        report,
        syncedIds.length
      );
      let serverParentRes = await serverUpsertReport(activeReportId, {
        data: {
          ownerId: resolvedOwnerId,
          ownerName: actorName,
          ...initialFields,
          syncVersion: 1,
          lastEditedByUid: uid,
          lastEditedByName: actorName,
        },
        merge: true,
        unionPhotoIds: syncedIds,
      });

      if (!serverParentRes.ok) {
        // Retry with a lightweight metadata-only parent payload (no signatures/full responses)
        serverParentRes = await serverUpsertReport(activeReportId, {
          data: {
            ...lightweightReportMeta,
            syncVersion: 1,
            lastEditedByUid: uid,
            lastEditedByName: actorName,
          },
          merge: true,
          unionPhotoIds: syncedIds,
        });
      }

      const serverParentSaved = serverParentRes.ok;

      if (!firestoreQuotaExhausted) {
        const buildParentMergePayload = () => ({
          ownerId: resolvedOwnerId,
          ownerName: actorName,
          ...initialFields,
          photoIds: arrayUnion(...syncedIds),
          syncVersion: 1,
          lastEditedByUid: uid,
          lastEditedByName: actorName,
          lastEditedBySessionId: CLIENT_SESSION_ID,
          updatedAt: serverTimestamp(),
        });
        try {
          await withFirestoreTimeout(
            setDoc(targetRef, buildParentMergePayload(), { merge: true }),
            12000,
            'Parent report save'
          );
        } catch (err) {
          if (isFirestoreUnavailableError(err) && serverParentSaved) {
            markFirestoreQuotaExhausted();
          } else if (isQuotaExceededError(err)) {
            markFirestoreQuotaExhausted();
          } else if (isPermissionDeniedError(err)) {
            await refreshAuthTokenSafely();
            try {
              await withFirestoreTimeout(
                setDoc(targetRef, buildParentMergePayload(), { merge: true }),
                12000,
                'Parent report save retry'
              );
            } catch (retryErr) {
              if (
                isQuotaExceededError(retryErr) ||
                (isFirestoreUnavailableError(retryErr) && serverParentSaved)
              ) {
                markFirestoreQuotaExhausted();
              } else if (!serverParentSaved) {
                handleFirestoreError(retryErr, OperationType.WRITE, reportPath);
              }
            }
          } else if (!serverParentSaved) {
            handleFirestoreError(err, OperationType.WRITE, reportPath);
          }
        }
      }
      if (serverParentSaved || !firestoreQuotaExhausted) {
        ensuredReportIds.set(cacheKey, resolvedOwnerId);
      }
    }

    const resp = report.responses[safeItemNumber] ?? createEmptyResponse();
    const storeLocation = clampString(report.meta.storeLocation, 200);
    const inspectionDate = clampString(report.meta.dateOfInspection, 20);
    const capturedAt = clampString(
      photo.capturedAt || new Date().toISOString(),
      40
    );
    const fileName = clampString(
      normalizeUploadedPhotoFileName(
        photo.fileName,
        `item-${safeItemNumber}.jpg`
      ),
      200
    );
    const caption = clampString(photo.caption, 500);
    const complied = sanitizeComplied(resp.complied);
    const deviation = clampString(resp.deviation, 2000);

    let effectiveDataUrl = safeDataUrl;
    const buildPlainPhotoData = (dataUrl: string): Record<string, unknown> => ({
      ownerId: resolvedOwnerId,
      uploadedByUid: uid,
      reportId: activeReportId,
      itemNumber: safeItemNumber,
      sectionCode: clampString(sectionCode, 4),
      sectionTitle: clampString(sectionTitle, 120),
      itemText: clampString(itemText, 400),
      complied,
      deviation,
      caption,
      fileName,
      storeLocation,
      inspectionDate,
      dataUrl,
      capturedAt,
      lastEditedBySessionId: CLIENT_SESSION_ID,
      lastEditedByName: actorName,
    });

    let plainPhotoData = buildPlainPhotoData(effectiveDataUrl);

    // Note: POST /api/cloud/reports/:reportId/photos already persists to Cloud SQL,
    // auto-creates a stub report if needed via reportMeta, and mirrors into cloudStore.vaultPhotos.
    let serverPhotoRes = await serverUpsertPhotos(
      activeReportId,
      [{ id: safePhotoId, data: plainPhotoData }],
      actorName,
      lightweightReportMeta
    );

    // Progressively auto-shrink and retry if the proxy rejected payload size (413) or dropped a large upload
    for (const targetMaxChars of [260_000, 150_000]) {
      if (serverPhotoRes.ok) break;
      if (effectiveDataUrl.length <= targetMaxChars) continue;
      if (
        serverPhotoRes.status !== 413 &&
        serverPhotoRes.status !== 400 &&
        !serverPhotoRes.networkError &&
        !serverPhotoRes.timedOut &&
        !(typeof serverPhotoRes.status === 'number' && serverPhotoRes.status >= 500)
      ) {
        break;
      }
      try {
        const lighterDataUrl = await ensureSafePhotoDataUrl(effectiveDataUrl, {
          hd: false,
          maxChars: targetMaxChars,
        });
        if (lighterDataUrl && lighterDataUrl.length < effectiveDataUrl.length) {
          effectiveDataUrl = lighterDataUrl;
          plainPhotoData = buildPlainPhotoData(effectiveDataUrl);
          serverPhotoRes = await serverUpsertPhotos(
            activeReportId,
            [{ id: safePhotoId, data: plainPhotoData }],
            actorName,
            lightweightReportMeta
          );
        }
      } catch {
        break;
      }
    }

    let serverPhotoSaved = serverPhotoRes.ok;

    const colPath = `reports/${activeReportId}/photos`;
    const photoPath = `${colPath}/${safePhotoId}`;
    const photoRef = doc(db, colPath, safePhotoId);

    if (!firestoreQuotaExhausted) {
      const buildPhotoPayload = () => ({
        ...plainPhotoData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      console.info('[PhotoUpload] Writing photo document', {
        photoPath,
        itemNumber: safeItemNumber,
        payloadChars: effectiveDataUrl.length,
      });
      try {
        await withFirestoreTimeout(
          setDoc(photoRef, buildPhotoPayload(), { merge: true }),
          12000,
          'Photo upload'
        );
      } catch (firstErr) {
        if (
          isQuotaExceededError(firstErr) ||
          (isFirestoreUnavailableError(firstErr) && serverPhotoSaved)
        ) {
          markFirestoreQuotaExhausted();
          if (!serverPhotoSaved) {
            const retried = await serverUpsertPhotos(
              activeReportId,
              [{ id: safePhotoId, data: plainPhotoData }],
              actorName
            );
            serverPhotoRes = retried;
            serverPhotoSaved = retried.ok;
            if (!retried.ok) {
              throw buildServerUploadError(
                'Online photo upload failed',
                retried
              );
            }
          }
        } else {
          if (isPermissionDeniedError(firstErr)) {
            await refreshAuthTokenSafely();
          }
          try {
            await withFirestoreTimeout(
              setDoc(photoRef, buildPhotoPayload(), { merge: true }),
              12000,
              'Photo upload retry'
            );
          } catch (retryErr) {
            if (
              isQuotaExceededError(retryErr) ||
              (isFirestoreUnavailableError(retryErr) && serverPhotoSaved)
            ) {
              markFirestoreQuotaExhausted();
            } else if (!serverPhotoSaved) {
              handleFirestoreError(retryErr, OperationType.WRITE, photoPath);
            }
          }
        }
      }
    } else if (!serverPhotoSaved) {
      throw buildServerUploadError(
        'Could not upload photo to the online cloud database',
        serverPhotoRes
      );
    }

    const liveStats = computeStats(report);
    const statsSyncPromise = serverUpsertReport(activeReportId, {
      data: {
        stats: liveStats,
        lastEditedByUid: uid,
        lastEditedByName: actorName,
        lastEditedBySessionId: CLIENT_SESSION_ID,
      },
      merge: true,
      unionPhotoIds: [safePhotoId],
      sessionId: CLIENT_SESSION_ID,
      editorName: actorName,
    });
    if (firestoreQuotaExhausted) {
      // POST /api/cloud/reports/:reportId/photos already updated photoIds & stats.photoCount;
      // sync remaining report metadata in the background so photo upload completes promptly.
      void statsSyncPromise;
    } else {
      await statsSyncPromise;
    }

    if (!firestoreQuotaExhausted) {
      try {
        const activeReportRef = doc(db, 'reports', activeReportId);
        await withFirestoreTimeout(
          setDoc(
            activeReportRef,
            {
              stats: liveStats,
              photoIds: arrayUnion(safePhotoId),
              lastEditedByUid: uid,
              lastEditedByName: actorName,
              lastEditedBySessionId: CLIENT_SESSION_ID,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
          15000,
          'Photo index update'
        );
      } catch (statsErr) {
        if (isQuotaExceededError(statsErr)) {
          markFirestoreQuotaExhausted();
        } else {
          console.warn(
            '[PhotoUpload] Non-fatal photoCount/index sync warning:',
            statsErr
          );
        }
      }
    }

    console.info('[PhotoUpload] Completed online photo upload', {
      photoPath,
      itemNumber: safeItemNumber,
      elapsedMs: Date.now() - startMs,
    });

    const storedRecord: StoredPhotoRecord = {
      id: safePhotoId,
      reportId: activeReportId,
      storeLocation: storeLocation || 'Untitled Store',
      inspectionDate,
      itemNumber: safeItemNumber,
      sectionCode,
      sectionTitle,
      itemText,
      complied,
      deviation,
      caption,
      capturedAt,
      fileName,
      dataUrl: effectiveDataUrl,
    };

    return {
      reportId: activeReportId,
      photoId: safePhotoId,
      safeDataUrl: effectiveDataUrl,
      storedRecord,
    };
  });
}

/**
 * Updates a synced photo's caption directly in Firestore and `/api/cloud/*`.
 */
export function updatePhotoCaptionOnline(
  reportId: string,
  photoId: string,
  caption: string
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const safePhotoId = sanitizeId(photoId, 'ph');
  return enqueueReportWrite(safeReportId, async () => {
    const cleanCaption = clampString(caption, 500);
    const serverSaved = (
      await serverUpsertPhotos(safeReportId, [
        { id: safePhotoId, data: { caption: cleanCaption } },
      ])
    ).ok;
    if (firestoreQuotaExhausted) return;

    const photoPath = `reports/${safeReportId}/photos/${safePhotoId}`;
    try {
      await withFirestoreTimeout(
        setDoc(
          doc(db, 'reports', safeReportId, 'photos', safePhotoId),
          {
            caption: cleanCaption,
            lastEditedBySessionId: CLIENT_SESSION_ID,
            lastEditedByName: clampString(resolveCurrentAccountActorName(), 160),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        15000,
        'Update photo caption'
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        markFirestoreQuotaExhausted();
        return;
      }
      if (!serverSaved) {
        handleFirestoreError(error, OperationType.UPDATE, photoPath);
      }
    }
  });
}

/**
 * Batch-updates photo captions for multiple photos within the same report.
 */
export function updatePhotosCaptionBatchOnline(
  reportId: string,
  updates: Array<{ photoId: string; caption: string }>
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  if (updates.length === 0) return Promise.resolve();
  return enqueueReportWrite(safeReportId, async () => {
    const serverSaved = (
      await serverUpsertPhotos(
        safeReportId,
        updates.map((u) => ({
          id: sanitizeId(u.photoId, 'ph'),
          data: { caption: clampString(u.caption, 500) },
        }))
      )
    ).ok;
    if (firestoreQuotaExhausted) return;

    const photosPath = `reports/${safeReportId}/photos`;
    const CHUNK_SIZE = 200;
    for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
      const chunk = updates.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        const safePhotoId = sanitizeId(entry.photoId, 'ph');
        batch.set(
          doc(db, photosPath, safePhotoId),
          {
            caption: clampString(entry.caption, 500),
            lastEditedBySessionId: CLIENT_SESSION_ID,
            lastEditedByName: clampString(resolveCurrentAccountActorName(), 160),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      try {
        await withFirestoreTimeout(batch.commit(), 20000, 'Batch update captions');
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
          return;
        }
        if (!serverSaved) {
          handleFirestoreError(error, OperationType.UPDATE, photosPath);
        }
      }
    }
  });
}

async function syncDirtyPhotoMetadataForReport(
  safeReportId: string,
  report: InspectionReport,
  dirty: ReportDirtyDelta | undefined
): Promise<void> {
  if (!dirty) return;
  const dirtyPhotoIdSet = new Set(dirty.photoIds ?? []);
  const dirtyItemSet = new Set(dirty.itemNumbers ?? []);
  const shouldSyncAllSynced = dirty.full || dirty.meta;

  const updates: Array<{
    photoId: string;
    plainData: Record<string, unknown>;
    fsData: Record<string, unknown>;
  }> = [];

  const storeLocation = clampString(report.meta.storeLocation, 200);
  const inspectionDate = clampString(report.meta.dateOfInspection, 20);

  for (const item of ALL_CHECKLIST_ITEMS) {
    const resp = report.responses[item.number];
    if (!resp || resp.photos.length === 0) continue;
    const itemDirty = shouldSyncAllSynced || dirtyItemSet.has(item.number);

    for (const ph of resp.photos) {
      if (ph.uploadState !== 'synced') continue;
      const safePhotoId = sanitizeId(ph.id, 'ph');
      if (
        !itemDirty &&
        !dirtyPhotoIdSet.has(safePhotoId) &&
        !dirtyPhotoIdSet.has(ph.id)
      ) {
        continue;
      }
      const plainData: Record<string, unknown> = {
        caption: clampString(ph.caption, 500),
        complied: sanitizeComplied(resp.complied),
        deviation: clampString(resp.deviation, 2000),
        storeLocation,
        inspectionDate,
      };
      updates.push({
        photoId: safePhotoId,
        plainData,
        fsData: {
          ...plainData,
          lastEditedBySessionId: CLIENT_SESSION_ID,
          lastEditedByName: clampString(resolveCurrentAccountActorName(), 160),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  if (updates.length === 0) return;

  await serverUpsertPhotos(
    safeReportId,
    updates.map((u) => ({ id: u.photoId, data: u.plainData }))
  );

  if (firestoreQuotaExhausted) return;

  const photosPath = `reports/${safeReportId}/photos`;
  const CHUNK_SIZE = 150;
  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const u of chunk) {
      batch.set(doc(db, photosPath, u.photoId), u.fsData, { merge: true });
    }
    try {
      await withFirestoreTimeout(batch.commit(), 20000, 'Photo metadata sync');
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaExhausted();
        return;
      }
      console.warn('[AutoSave] Non-fatal photo metadata sync notice:', err);
    }
  }
}

/**
 * Atomic, zero-pre-read online autosave for `/reports/{reportId}` using `setDoc(..., { merge: true })`
 * plus server cloud database mirroring & automatic failover when Firestore quota is exhausted.
 */
export function autosaveReportDocumentOnline(
  uid: string,
  report: InspectionReport,
  options?: {
    actorName?: string;
    isOwner?: boolean;
    nextSyncVersion?: number;
    dirty?: ReportDirtyDelta;
  }
): Promise<{ reportId: string; updatedAt: string; syncVersion: number }> {
  const safeReportId = sanitizeId(report.id, 'insp');
  const isOwner = options?.isOwner ?? true;
  const actorName = clampString(
    options?.actorName || resolveCurrentAccountActorName(),
    160
  );
  const nextSyncVersion = clampSyncVersion(options?.nextSyncVersion ?? 1);

  return enqueueReportWrite(safeReportId, async () => {
    const activeReportPath = `reports/${safeReportId}`;
    const activeReportRef = doc(db, 'reports', safeReportId);
    const cacheKey = `${uid}:${safeReportId}`;
    const isKnownOnline = ensuredReportIds.has(cacheKey);
    const syncedPhotoIds = collectSyncedReportPhotoIds(report);

    const buildPlainAndFirestorePayloads = async (): Promise<{
      plain: Record<string, unknown>;
      firestorePayload: Record<string, unknown>;
    }> => {
      const dirty = options?.dirty;
      if (!isKnownOnline || !dirty || dirty.full) {
        const common = await buildCommonReportFieldsAsync(
          report,
          syncedPhotoIds.length
        );
        const plain: Record<string, unknown> = {
          ...(isOwner || !isKnownOnline
            ? { ownerId: uid, ownerName: actorName }
            : {}),
          ...common,
          syncVersion: nextSyncVersion,
          lastEditedByUid: uid,
          lastEditedByName: actorName,
        };
        const firestorePayload: Record<string, unknown> = {
          ...plain,
          updatedAt: serverTimestamp(),
        };
        if (syncedPhotoIds.length > 0) {
          firestorePayload.photoIds = arrayUnion(...syncedPhotoIds);
        } else if (!isKnownOnline) {
          firestorePayload.photoIds = [];
          plain.photoIds = [];
        }
        if (!isKnownOnline) {
          firestorePayload.createdAt = serverTimestamp();
        }
        return { plain, firestorePayload };
      }

      const plain: Record<string, unknown> = {
        stats: computeStats(report, syncedPhotoIds.length),
        syncVersion: nextSyncVersion,
        lastEditedByUid: uid,
        lastEditedByName: actorName,
      };

      if (dirty.meta) {
        plain.documentationNo = clampString(
          report.meta.documentationNo || FORM_DOCUMENTATION_NO,
          40
        );
        plain.revisionNo = clampString(
          report.meta.revisionNo || FORM_REVISION_NO,
          20
        );
        plain.dateOfInspection = clampString(report.meta.dateOfInspection, 20);
        plain.storeLocation = clampString(report.meta.storeLocation, 200);
        plain.reportSequence = normalizeReportSequence(
          report.meta.reportSequence
        );
        plain.timeOfInspection = clampString(report.meta.timeOfInspection, 20);
        plain.timeOfInspectionEnded = clampString(
          report.meta.timeOfInspectionEnded ?? '',
          20
        );
        plain.inspectedBy = clampString(report.meta.inspectedBy, 160);
      }

      if (dirty.itemNumbers.length > 0) {
        const responsesPatch: Record<string, unknown> = {};
        for (const num of dirty.itemNumbers) {
          const r = report.responses[num] ?? createEmptyResponse();
          responsesPatch[String(num)] = buildSingleResponsePayload(r);
        }
        plain.responses = responsesPatch;
      }

      if (dirty.signOffKeys.length > 0) {
        const signOffsPatch: Record<string, unknown> = {};
        for (const roleKey of dirty.signOffKeys) {
          signOffsPatch[roleKey] = await buildSingleSignOffPayloadAsync(
            report.signOffs[roleKey]
          );
        }
        plain.signOffs = signOffsPatch;
      }

      const firestorePayload: Record<string, unknown> = {
        ...plain,
        updatedAt: serverTimestamp(),
      };
      if (syncedPhotoIds.length > 0) {
        firestorePayload.photoIds = arrayUnion(...syncedPhotoIds);
      }

      return { plain, firestorePayload };
    };

    const { plain, firestorePayload } = await buildPlainAndFirestorePayloads();

    // Always persist via instant WebSocket delta (with HTTP POST fallback) for real-time multi-inspector broadcast
    const serverRes = await serverUpsertReport(safeReportId, {
      data: { ...plain, lastEditedBySessionId: CLIENT_SESSION_ID },
      merge: true,
      unionPhotoIds: syncedPhotoIds,
      sessionId: CLIENT_SESSION_ID,
      editorName: actorName,
    });
    const serverSaved = serverRes.ok;
    const authoritativeSyncVersion =
      typeof serverRes.syncVersion === 'number'
        ? clampSyncVersion(serverRes.syncVersion)
        : nextSyncVersion;
    const authoritativeUpdatedAt =
      serverRes.updatedAt || new Date().toISOString();

    if (!firestoreQuotaExhausted) {
      const firestorePayloadWithMeta = {
        ...firestorePayload,
        syncVersion: authoritativeSyncVersion,
        lastEditedBySessionId: CLIENT_SESSION_ID,
      };
      try {
        await withFirestoreTimeout(
          setDoc(activeReportRef, firestorePayloadWithMeta, { merge: true }),
          12000,
          'Autosave report'
        );
      } catch (error) {
        if (
          isQuotaExceededError(error) ||
          (isFirestoreUnavailableError(error) && serverSaved)
        ) {
          markFirestoreQuotaExhausted();
        } else {
          if (isPermissionDeniedError(error)) {
            await refreshAuthTokenSafely();
          }
          try {
            const retryPayloads = await buildPlainAndFirestorePayloads();
            await withFirestoreTimeout(
              setDoc(
                activeReportRef,
                {
                  ...retryPayloads.firestorePayload,
                  syncVersion: authoritativeSyncVersion,
                  lastEditedBySessionId: CLIENT_SESSION_ID,
                },
                {
                  merge: true,
                }
              ),
              12000,
              'Autosave report retry'
            );
          } catch (retryErr) {
            if (
              isQuotaExceededError(retryErr) ||
              (isFirestoreUnavailableError(retryErr) && serverSaved)
            ) {
              markFirestoreQuotaExhausted();
            } else if (!serverSaved) {
              handleFirestoreError(
                retryErr,
                OperationType.WRITE,
                activeReportPath
              );
            }
          }
        }
      }
    } else if (!serverSaved) {
      throw buildServerUploadError(
        'Could not save this report online',
        serverRes
      );
    }

    ensuredReportIds.set(cacheKey, uid);
    await syncDirtyPhotoMetadataForReport(safeReportId, report, options?.dirty);

    return {
      reportId: safeReportId,
      updatedAt: authoritativeUpdatedAt,
      syncVersion: authoritativeSyncVersion,
    };
  });
}

/**
 * Saves (creates or updates) an inspection report AND syncs its photo proofs
 * to `/reports/{reportId}/photos/{photoId}` in Firestore and `/api/cloud/*`.
 * Only uploads full base64 image data for photos that are not yet marked `'synced'`,
 * avoiding redundant multi-megabyte re-uploads on subsequent report saves.
 */
export function saveReportOnline(
  uid: string,
  report: InspectionReport,
  options?: {
    actorName?: string;
    reportOwnerId?: string;
    nextSyncVersion?: number;
  }
): Promise<{
  report: InspectionReport;
  syncVersion: number;
  syncedPhotoCount: number;
  failedPhotoCount: number;
}> {
  const safeReportId = sanitizeId(report.id, 'insp');
  const expectedOwnerId = options?.reportOwnerId || uid;
  const actorName = clampString(
    options?.actorName || resolveCurrentAccountActorName(),
    160
  );
  const nextSyncVersion = clampSyncVersion(options?.nextSyncVersion ?? 1);

  return enqueueReportWrite(safeReportId, async () => {
    const activeReportPath = `reports/${safeReportId}`;
    const activeReportRef = doc(db, 'reports', safeReportId);
    const cacheKey = `${uid}:${safeReportId}`;
    const isKnownOnline = ensuredReportIds.has(cacheKey);
    const commonFields = await buildCommonReportFieldsAsync(report);
    const initialPhotoIds = collectReportPhotoIds(report);

    const plainParentData: Record<string, unknown> = {
      ownerId: expectedOwnerId,
      ownerName: actorName,
      ...commonFields,
      photoIds: initialPhotoIds,
      syncVersion: nextSyncVersion,
      lastEditedByUid: uid,
      lastEditedByName: actorName,
    };

    const serverParentRes = await serverUpsertReport(safeReportId, {
      data: { ...plainParentData, lastEditedBySessionId: CLIENT_SESSION_ID },
      merge: true,
      unionPhotoIds: initialPhotoIds,
      sessionId: CLIENT_SESSION_ID,
      editorName: actorName,
    });
    const serverParentSaved = serverParentRes.ok;
    const authoritativeSyncVersion =
      typeof serverParentRes.syncVersion === 'number'
        ? clampSyncVersion(serverParentRes.syncVersion)
        : nextSyncVersion;

    if (!firestoreQuotaExhausted) {
      const buildParentPayload = () => ({
        ...plainParentData,
        syncVersion: authoritativeSyncVersion,
        lastEditedBySessionId: CLIENT_SESSION_ID,
        ...(!isKnownOnline ? { createdAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });

      try {
        await withFirestoreTimeout(
          setDoc(activeReportRef, buildParentPayload(), { merge: true }),
          12000,
          'Save report'
        );
      } catch (error) {
        if (
          isQuotaExceededError(error) ||
          (isFirestoreUnavailableError(error) && serverParentSaved)
        ) {
          markFirestoreQuotaExhausted();
        } else {
          if (isPermissionDeniedError(error)) {
            await refreshAuthTokenSafely();
          }
          try {
            await withFirestoreTimeout(
              setDoc(activeReportRef, buildParentPayload(), { merge: true }),
              12000,
              'Save report retry'
            );
          } catch (retryErr) {
            if (
              isQuotaExceededError(retryErr) ||
              (isFirestoreUnavailableError(retryErr) && serverParentSaved)
            ) {
              markFirestoreQuotaExhausted();
            } else if (!serverParentSaved) {
              handleFirestoreError(
                retryErr,
                OperationType.WRITE,
                activeReportPath
              );
            }
          }
        }
      }
    } else if (!serverParentSaved) {
      throw buildServerUploadError(
        'Could not save this report online',
        serverParentRes
      );
    }

    ensuredReportIds.set(cacheKey, expectedOwnerId);

    const photosColPath = `reports/${safeReportId}/photos`;
    const desiredPhotoIds = new Set<string>();
    const updatedResponses: Record<number, ItemResponse> = { ...report.responses };
    let failedPhotoCount = 0;

    interface PhotoWriteOp {
      ref: ReturnType<typeof doc>;
      photoId: string;
      needsFullUpload: boolean;
      plainFullData: Record<string, unknown>;
      plainMetaData: Record<string, unknown>;
      fullData: Record<string, unknown>;
      metaOnlyData: Record<string, unknown>;
    }

    const photoWriteOps: PhotoWriteOp[] = [];

    for (const section of CHECKLIST_SECTIONS) {
      for (const item of section.items) {
        const resp = report.responses[item.number];
        if (!resp || resp.photos.length === 0) continue;

        const safePhotos: PhotoProof[] = [];
        for (const ph of resp.photos) {
          const safePhotoId = sanitizeId(ph.id, 'ph');
          const photoRef = doc(db, photosColPath, safePhotoId);
          const alreadySynced =
            ph.uploadState === 'synced' &&
            typeof ph.dataUrl === 'string' &&
            ph.dataUrl.length > 100 &&
            ph.dataUrl.length <= MAX_FIRESTORE_PHOTO_DATAURL_CHARS;

          let safeDataUrl = ph.dataUrl;
          if (!alreadySynced) {
            try {
              safeDataUrl = await ensureSafePhotoDataUrl(ph.dataUrl, {
                hd: true,
              });
            } catch {
              failedPhotoCount += 1;
              safePhotos.push({
                ...ph,
                id: safePhotoId,
                uploadState: 'error',
                uploadError: 'Could not prepare image for upload',
                uploadErrorCode: 'client/invalid-image',
              });
              continue;
            }

            if (
              !safeDataUrl ||
              safeDataUrl.length > MAX_FIRESTORE_PHOTO_DATAURL_CHARS
            ) {
              failedPhotoCount += 1;
              safePhotos.push({
                ...ph,
                id: safePhotoId,
                uploadState: 'error',
                uploadError: 'Photo exceeds 920 KB HD storage limit',
                uploadErrorCode: 'client/payload-too-large',
              });
              continue;
            }
          }

          desiredPhotoIds.add(safePhotoId);

          const plainMetaData: Record<string, unknown> = {
            caption: clampString(ph.caption, 500),
            complied: sanitizeComplied(resp.complied),
            deviation: clampString(resp.deviation, 2000),
            storeLocation: commonFields.storeLocation,
            inspectionDate: commonFields.dateOfInspection,
          };

          const metaOnlyData: Record<string, unknown> = {
            ...plainMetaData,
            updatedAt: serverTimestamp(),
          };

          const plainFullData: Record<string, unknown> = {
            ownerId: expectedOwnerId,
            uploadedByUid: uid,
            reportId: safeReportId,
            itemNumber: item.number,
            sectionCode: clampString(section.code, 4),
            sectionTitle: clampString(section.title, 120),
            itemText: clampString(item.text, 400),
            complied: sanitizeComplied(resp.complied),
            deviation: clampString(resp.deviation, 2000),
            caption: clampString(ph.caption, 500),
            fileName: clampString(
              normalizeUploadedPhotoFileName(
                ph.fileName,
                `item-${item.number}.jpg`
              ),
              200
            ),
            storeLocation: commonFields.storeLocation,
            inspectionDate: commonFields.dateOfInspection,
            dataUrl: safeDataUrl,
            capturedAt: clampString(
              ph.capturedAt || new Date().toISOString(),
              40
            ),
          };

          const fullData: Record<string, unknown> = {
            ...plainFullData,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          photoWriteOps.push({
            ref: photoRef,
            photoId: safePhotoId,
            needsFullUpload: !alreadySynced,
            plainFullData,
            plainMetaData,
            fullData,
            metaOnlyData,
          });

          safePhotos.push({
            ...ph,
            id: safePhotoId,
            dataUrl: safeDataUrl,
            uploadState: 'synced',
            uploadError: undefined,
            uploadErrorCode: undefined,
          });
        }

        updatedResponses[item.number] = {
          ...resp,
          photos: safePhotos,
        };
      }
    }

    // Mirror photos to the server Cloud SQL database:
    // - Already-synced photos only send tiny metadata updates (caption/complied/deviation)
    // - Unsynced photos upload individually with progressive auto-shrink fallback so one large photo never blocks the report save
    const serverFailedPhotoIds = new Set<string>();
    let lastServerPhotoError: ServerRequestResult = { ok: true, status: 200 };
    const shrunkDataUrlByPhotoId = new Map<string, string>();

    const serverMetaOps = photoWriteOps.filter((op) => !op.needsFullUpload);
    if (serverMetaOps.length > 0) {
      await serverUpsertPhotos(
        safeReportId,
        serverMetaOps.map((op) => ({
          id: op.photoId,
          data: op.plainMetaData,
        })),
        actorName
      );
    }

    const serverFullOps = photoWriteOps.filter((op) => op.needsFullUpload);
    for (const op of serverFullOps) {
      let effectiveData = op.plainFullData;
      let res = await serverUpsertPhotos(
        safeReportId,
        [{ id: op.photoId, data: effectiveData }],
        actorName
      );

      for (const targetMaxChars of [260_000, 150_000]) {
        if (res.ok) break;
        const currUrl =
          typeof effectiveData.dataUrl === 'string' ? effectiveData.dataUrl : '';
        if (currUrl.length <= targetMaxChars) continue;
        try {
          const lighter = await ensureSafePhotoDataUrl(currUrl, {
            hd: false,
            maxChars: targetMaxChars,
          });
          if (lighter && lighter.length < currUrl.length) {
            effectiveData = { ...effectiveData, dataUrl: lighter };
            res = await serverUpsertPhotos(
              safeReportId,
              [{ id: op.photoId, data: effectiveData }],
              actorName
            );
            if (res.ok) {
              shrunkDataUrlByPhotoId.set(op.photoId, lighter);
            }
          }
        } catch {
          break;
        }
      }

      if (!res.ok) {
        serverFailedPhotoIds.add(op.photoId);
        lastServerPhotoError = res;
      }
    }

    if (shrunkDataUrlByPhotoId.size > 0) {
      for (const item of ALL_CHECKLIST_ITEMS) {
        const resp = updatedResponses[item.number];
        if (!resp || resp.photos.length === 0) continue;
        let touched = false;
        const nextPhotos = resp.photos.map((ph) => {
          const shrunk = shrunkDataUrlByPhotoId.get(ph.id);
          if (!shrunk) return ph;
          touched = true;
          return { ...ph, dataUrl: shrunk };
        });
        if (touched) {
          updatedResponses[item.number] = { ...resp, photos: nextPhotos };
        }
      }
    }

    const serverPhotosSaved = serverFailedPhotoIds.size === 0;
    const failedChunkPhotoIds = new Set<string>();
    let fatalBatchError: unknown = null;

    if (firestoreQuotaExhausted) {
      if (!serverPhotosSaved) {
        for (const failedId of serverFailedPhotoIds) {
          failedChunkPhotoIds.add(failedId);
          failedPhotoCount += 1;
        }
        fatalBatchError = buildServerUploadError(
          'Could not upload photo to the online cloud server',
          lastServerPhotoError
        );
      }
    } else {
      // 1) Upload any unsynced photos (with full base64 dataUrl) in small chunks of 3
      const fullUploads = photoWriteOps.filter((op) => op.needsFullUpload);
      const FULL_CHUNK_SIZE = 3;
      for (let i = 0; i < fullUploads.length; i += FULL_CHUNK_SIZE) {
        if (firestoreQuotaExhausted) break;
        const chunk = fullUploads.slice(i, i + FULL_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(op.ref, op.fullData, { merge: true });
        }
        try {
          await withFirestoreTimeout(
            batch.commit(),
            12000,
            'Batch photo upload'
          );
        } catch (batchErr) {
          if (
            isQuotaExceededError(batchErr) ||
            (isFirestoreUnavailableError(batchErr) && serverPhotosSaved)
          ) {
            markFirestoreQuotaExhausted();
            break;
          }
          for (const op of chunk) {
            try {
              await withFirestoreTimeout(
                setDoc(op.ref, op.fullData, { merge: true }),
                12000,
                'Single photo upload'
              );
            } catch (singleErr) {
              if (
                isQuotaExceededError(singleErr) ||
                (isFirestoreUnavailableError(singleErr) && serverPhotosSaved)
              ) {
                markFirestoreQuotaExhausted();
                break;
              }
              if (!serverPhotosSaved) {
                failedChunkPhotoIds.add(op.photoId);
                failedPhotoCount += 1;
                fatalBatchError = singleErr;
              }
            }
          }
        }
      }

      // 2) Sync lightweight metadata (caption, complied, deviation) for already-synced photos
      const metaUpdates = photoWriteOps.filter((op) => !op.needsFullUpload);
      const META_CHUNK_SIZE = 100;
      for (let i = 0; i < metaUpdates.length; i += META_CHUNK_SIZE) {
        if (firestoreQuotaExhausted) break;
        const chunk = metaUpdates.slice(i, i + META_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(op.ref, op.metaOnlyData, { merge: true });
        }
        try {
          await withFirestoreTimeout(
            batch.commit(),
            12000,
            'Photo metadata update'
          );
        } catch (metaErr) {
          if (
            isQuotaExceededError(metaErr) ||
            (isFirestoreUnavailableError(metaErr) && serverPhotosSaved)
          ) {
            markFirestoreQuotaExhausted();
            break;
          }
          console.warn(
            '[SaveOnline] Non-fatal photo metadata sync notice:',
            metaErr
          );
        }
      }
    }

    if (failedChunkPhotoIds.size > 0) {
      for (const item of ALL_CHECKLIST_ITEMS) {
        const resp = updatedResponses[item.number];
        if (!resp || resp.photos.length === 0) continue;
        updatedResponses[item.number] = {
          ...resp,
          photos: resp.photos.map((ph) =>
            failedChunkPhotoIds.has(ph.id)
              ? {
                  ...ph,
                  uploadState: 'error',
                  uploadError:
                    fatalBatchError instanceof Error
                      ? fatalBatchError.message.slice(0, 120)
                      : 'Cloud upload failed',
                }
              : ph
          ),
        };
      }
    }

    const confirmedPhotoIds = sanitizePhotoIdList(
      Array.from(desiredPhotoIds).filter((id) => !failedChunkPhotoIds.has(id))
    );

    if (
      !firestoreQuotaExhausted &&
      (failedChunkPhotoIds.size > 0 ||
        confirmedPhotoIds.length !== initialPhotoIds.length)
    ) {
      try {
        await withFirestoreTimeout(
          setDoc(
            activeReportRef,
            {
              stats: {
                ...commonFields.stats,
                photoCount: Math.min(500, confirmedPhotoIds.length),
              },
              photoIds: confirmedPhotoIds,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
          15000,
          'Finalize photo count'
        );
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
        } else {
          console.warn(
            '[SaveOnline] Non-fatal photo count finalize warning:',
            error
          );
        }
      }
    }

    const syncedSignOffs = {
      performedBy: {
        ...report.signOffs.performedBy,
        signatureDataUrl: commonFields.signOffs.performedBy.signatureDataUrl,
      },
      acknowledgedBy: {
        ...report.signOffs.acknowledgedBy,
        signatureDataUrl: commonFields.signOffs.acknowledgedBy.signatureDataUrl,
      },
      notedBy: {
        ...report.signOffs.notedBy,
        signatureDataUrl: commonFields.signOffs.notedBy.signatureDataUrl,
      },
      reviewedBy: {
        ...report.signOffs.reviewedBy,
        signatureDataUrl: commonFields.signOffs.reviewedBy.signatureDataUrl,
      },
      approvedBy: {
        ...report.signOffs.approvedBy,
        signatureDataUrl: commonFields.signOffs.approvedBy.signatureDataUrl,
      },
    };

    return {
      report: {
        ...report,
        id: safeReportId,
        updatedAt: new Date().toISOString(),
        responses: updatedResponses,
        signOffs: syncedSignOffs,
      },
      syncVersion: authoritativeSyncVersion,
      syncedPhotoCount: confirmedPhotoIds.length,
      failedPhotoCount,
    };
  });
}

/**
 * Loads a complete InspectionReport (with all attached photos from its subcollection)
 * plus its collaboration/sharing metadata. Works for Owners, Editors, Viewers, and Public users.
 * Automatically merges and fails over to `/api/cloud/reports/:reportId` when Firestore quota is exhausted.
 */
export async function loadReportWithPhotosOnline(
  uid: string,
  reportId: string,
  userEmail?: string | null
): Promise<LoadedCloudReport | null> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const reportPath = `reports/${safeReportId}`;

  const serverRes = await serverFetchSingleReport(safeReportId);
  let fsData: Record<string, unknown> | null = null;

  if (!firestoreReadQuotaExhausted) {
    try {
      const snap = await withFirestoreTimeout(
        getDoc(doc(db, 'reports', safeReportId)),
        20000,
        'Load report'
      );
      if (snap.exists()) {
        fsData = snap.data() as Record<string, unknown>;
        publicCloudSeedMirror.reports[safeReportId] = fsData;
      }
    } catch (error) {
      if (isQuotaExceededError(error)) {
        markFirestoreReadQuotaExhausted();
      } else if (!serverRes.exists) {
        handleFirestoreError(error, OperationType.GET, reportPath);
      }
    }
  }

  let d: Record<string, unknown> | null = fsData;
  if (serverRes.exists && serverRes.data) {
    if (!d) {
      d = serverRes.data;
    } else {
      const fsUpdated = toIsoString(d.updatedAt);
      const srvUpdated = toIsoString(serverRes.data.updatedAt);
      if (srvUpdated >= fsUpdated) {
        d = { ...d, ...serverRes.data };
      }
    }
  }

  if (!d) return null;

  const collaboration = mapDocToCollaboration(d, uid, userEmail);
  const photosPath = `reports/${safeReportId}/photos`;

  const photosByItem = new Map<number, PhotoProof[]>();
  const ingestedPhotoIds = new Set<string>();

  const ingestPhotoDoc = (id: string, pd: Record<string, unknown>) => {
    if (ingestedPhotoIds.has(id)) return;
    const itemNum = Number(pd.itemNumber);
    if (!itemNum) return;
    ingestedPhotoIds.add(id);
    const list = photosByItem.get(itemNum) ?? [];
    list.push({
      id,
      dataUrl: String(pd.dataUrl ?? ''),
      caption: String(pd.caption ?? ''),
      capturedAt: String(pd.capturedAt ?? new Date().toISOString()),
      fileName: String(pd.fileName ?? `item-${itemNum}.jpg`),
      uploadState: 'synced',
    });
    photosByItem.set(itemNum, list);
  };

  // Ingest server photos first
  for (const sp of serverRes.photos) {
    if (sp && sp.id && sp.data) {
      ingestPhotoDoc(sp.id, sp.data);
    }
  }

  if (!firestoreReadQuotaExhausted) {
    try {
      const photoDocs = await withFirestoreTimeout(
        getDocs(query(collection(db, photosPath), limit(100))),
        20000,
        'Load report photos'
      );
      if (!publicCloudSeedMirror.photos[safeReportId]) {
        publicCloudSeedMirror.photos[safeReportId] = {};
      }
      for (const pDoc of photoDocs.docs) {
        const pd = pDoc.data() as Record<string, unknown>;
        publicCloudSeedMirror.photos[safeReportId][pDoc.id] = pd;
        ingestPhotoDoc(pDoc.id, pd);
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreReadQuotaExhausted();
      } else if (collaboration.photoIds.length > 0) {
        const photoSnaps = await Promise.all(
          collaboration.photoIds.map(async (photoId) => {
            try {
              return await getDoc(doc(db, photosPath, photoId));
            } catch {
              return null;
            }
          })
        );
        for (const pSnap of photoSnaps) {
          if (pSnap && pSnap.exists()) {
            ingestPhotoDoc(pSnap.id, pSnap.data() as Record<string, unknown>);
          }
        }
      }
    }
  }

  for (const [, list] of photosByItem) {
    list.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  }

  const rawResponses = (d.responses ?? {}) as Record<
    string,
    { complied?: ComplianceStatus; deviation?: string; correctiveAction?: string }
  >;
  const responses: Record<number, ItemResponse> = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    const raw = rawResponses[String(item.number)];
    responses[item.number] = {
      complied: sanitizeComplied(raw?.complied),
      deviation: String(raw?.deviation ?? ''),
      correctiveAction: String(raw?.correctiveAction ?? ''),
      photos: photosByItem.get(item.number) ?? [],
    };
  }

  const signOffsRaw = (d.signOffs ?? {}) as Record<
    string,
    { printedName?: string; date?: string; signatureDataUrl?: string | null }
  >;

  ensuredReportIds.set(`${uid}:${safeReportId}`, collaboration.ownerId);

  return {
    report: {
      id: safeReportId,
      updatedAt: toIsoString(d.updatedAt),
      meta: {
        documentationNo: String(d.documentationNo ?? FORM_DOCUMENTATION_NO),
        revisionNo: String(d.revisionNo ?? FORM_REVISION_NO),
        dateOfInspection: String(d.dateOfInspection ?? ''),
        storeLocation: String(d.storeLocation ?? ''),
        reportSequence: parseOptionalSequence(d.reportSequence),
        timeOfInspection: String(d.timeOfInspection ?? ''),
        timeOfInspectionEnded: String(d.timeOfInspectionEnded ?? ''),
        inspectedBy: String(d.inspectedBy ?? ''),
      },
      responses,
      signOffs: {
        performedBy: {
          printedName: String(signOffsRaw.performedBy?.printedName ?? ''),
          date: String(signOffsRaw.performedBy?.date ?? ''),
          signatureDataUrl: signOffsRaw.performedBy?.signatureDataUrl ?? null,
        },
        acknowledgedBy: {
          printedName: String(signOffsRaw.acknowledgedBy?.printedName ?? ''),
          date: String(signOffsRaw.acknowledgedBy?.date ?? ''),
          signatureDataUrl: signOffsRaw.acknowledgedBy?.signatureDataUrl ?? null,
        },
        notedBy: {
          printedName: String(signOffsRaw.notedBy?.printedName ?? ''),
          date: String(signOffsRaw.notedBy?.date ?? ''),
          signatureDataUrl: signOffsRaw.notedBy?.signatureDataUrl ?? null,
        },
        reviewedBy: {
          printedName: String(signOffsRaw.reviewedBy?.printedName ?? ''),
          date: String(signOffsRaw.reviewedBy?.date ?? ''),
          signatureDataUrl: signOffsRaw.reviewedBy?.signatureDataUrl ?? null,
        },
        approvedBy: {
          printedName: String(signOffsRaw.approvedBy?.printedName ?? ''),
          date: String(signOffsRaw.approvedBy?.date ?? ''),
          signatureDataUrl: signOffsRaw.approvedBy?.signatureDataUrl ?? null,
        },
      },
    },
    collaboration,
  };
}

/**
 * Loads all online photo proof records across the specified cloud reports for the Photo Vault.
 */
export async function loadAllUserPhotosOnline(
  _uid: string,
  reportIds: string[]
): Promise<StoredPhotoRecord[]> {
  const byId = new Map<string, StoredPhotoRecord>();

  const [serverPhotos, vaultPhotos] = await Promise.all([
    serverFetchPhotosForReports(reportIds),
    serverFetchVaultPhotos(),
  ]);
  for (const sp of [...serverPhotos, ...vaultPhotos]) {
    if (!sp || !sp.id || !sp.data) continue;
    const pd = sp.data;
    byId.set(sp.id, {
      id: sp.id,
      reportId: sp.reportId || String(pd.reportId ?? 'vault'),
      storeLocation: String(pd.storeLocation ?? 'Untitled Store'),
      inspectionDate: String(pd.inspectionDate ?? ''),
      itemNumber: Number(pd.itemNumber ?? 1),
      sectionCode: String(pd.sectionCode ?? 'A'),
      sectionTitle: String(pd.sectionTitle ?? ''),
      itemText: String(pd.itemText ?? ''),
      complied: sanitizeComplied(pd.complied),
      deviation: String(pd.deviation ?? ''),
      caption: String(pd.caption ?? ''),
      capturedAt: String(pd.capturedAt ?? ''),
      fileName: String(pd.fileName ?? ''),
      dataUrl: String(pd.dataUrl ?? ''),
    });
  }

  if (!firestoreReadQuotaExhausted) {
    const settled = await Promise.allSettled(
      reportIds.map(async (reportId) => {
        const photosPath = `reports/${reportId}/photos`;
        const snap = await withFirestoreTimeout(
          getDocs(query(collection(db, photosPath), limit(100))),
          20000,
          'Load report photos'
        );
        return snap.docs.map((pDoc): StoredPhotoRecord => {
          const pd = pDoc.data();
          return {
            id: pDoc.id,
            reportId,
            storeLocation: String(pd.storeLocation ?? 'Untitled Store'),
            inspectionDate: String(pd.inspectionDate ?? ''),
            itemNumber: Number(pd.itemNumber ?? 1),
            sectionCode: String(pd.sectionCode ?? 'A'),
            sectionTitle: String(pd.sectionTitle ?? ''),
            itemText: String(pd.itemText ?? ''),
            complied: sanitizeComplied(pd.complied),
            deviation: String(pd.deviation ?? ''),
            caption: String(pd.caption ?? ''),
            capturedAt: String(pd.capturedAt ?? ''),
            fileName: String(pd.fileName ?? ''),
            dataUrl: String(pd.dataUrl ?? ''),
          };
        });
      })
    );

    for (let i = 0; i < settled.length; i++) {
      const res = settled[i];
      if (res.status === 'fulfilled') {
        for (const rec of res.value) {
          if (!byId.has(rec.id)) {
            byId.set(rec.id, rec);
          }
        }
      } else if (isQuotaExceededError(res.reason)) {
        markFirestoreReadQuotaExhausted();
      } else {
        console.warn(
          `[PhotoVault] Could not load photos for report ${reportIds[i]}:`,
          res.reason
        );
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    (b.capturedAt || '').localeCompare(a.capturedAt || '')
  );
}

/**
 * Deletes an online report, its photo subcollection documents, and any active share link atomically.
 */
export function deleteReportOnline(
  uid: string,
  reportId: string
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  return enqueueReportWrite(safeReportId, async () => {
    const mirrorBeforeDelete = getMirrorSingleReport(safeReportId);
    const knownMirrorPhotoIds = mirrorBeforeDelete.photos.map((p) => p.id);
    const knownMirrorShareId =
      typeof mirrorBeforeDelete.data?.activeShareLinkId === 'string' &&
      mirrorBeforeDelete.data.activeShareLinkId
        ? mirrorBeforeDelete.data.activeShareLinkId
        : null;

    const serverDeleted = await serverDeleteReport(safeReportId);
    ensuredReportIds.delete(`${uid}:${safeReportId}`);

    if (firestoreQuotaExhausted) return;

    const reportPath = `reports/${safeReportId}`;
    const reportRef = doc(db, 'reports', safeReportId);
    const photosPath = `reports/${safeReportId}/photos`;

    let activeShareLinkId: string | null = knownMirrorShareId;
    if (!firestoreReadQuotaExhausted) {
      try {
        const rSnap = await getDoc(reportRef);
        if (rSnap.exists()) {
          const sid = rSnap.data().activeShareLinkId;
          if (typeof sid === 'string' && sid) activeShareLinkId = sid;
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreReadQuotaExhausted();
        }
      }
    }

    let photoDocIds: string[] = [...knownMirrorPhotoIds];
    if (!firestoreReadQuotaExhausted) {
      try {
        const snap = await getDocs(query(collection(db, photosPath), limit(100)));
        photoDocIds = Array.from(
          new Set([...knownMirrorPhotoIds, ...snap.docs.map((d) => d.id)])
        );
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreReadQuotaExhausted();
        } else if (!serverDeleted) {
          handleFirestoreError(error, OperationType.DELETE, photosPath);
        }
      }
    }

    // Batch-delete photos in chunks of 400
    for (let i = 0; i < photoDocIds.length; i += 400) {
      const batch = writeBatch(db);
      for (const pid of photoDocIds.slice(i, i + 400)) {
        batch.delete(doc(db, photosPath, pid));
      }
      try {
        await batch.commit();
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
          return;
        }
        if (!serverDeleted) {
          handleFirestoreError(error, OperationType.DELETE, photosPath);
        }
      }
    }

    try {
      const finalBatch = writeBatch(db);
      finalBatch.delete(reportRef);
      if (activeShareLinkId) {
        finalBatch.delete(doc(db, 'shareLinks', activeShareLinkId));
      }
      await finalBatch.commit();
    } catch (error) {
      if (isQuotaExceededError(error)) {
        markFirestoreQuotaExhausted();
        return;
      }
      try {
        await deleteDoc(reportRef);
      } catch (err2) {
        if (isQuotaExceededError(err2)) {
          markFirestoreQuotaExhausted();
          return;
        }
        if (!serverDeleted) {
          handleFirestoreError(err2, OperationType.DELETE, reportPath);
        }
      }
      console.warn('[DeleteReport] Non-fatal shareLink cleanup note:', error);
    }
  });
}

/**
 * Batch-deletes multiple photos from a single report in Firestore and `/api/cloud/*`.
 */
export function deletePhotosBatchOnline(
  uid: string,
  reportId: string,
  photoIds: string[],
  options?: { deleteFromVault?: boolean }
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const safePhotoIds = Array.from(
    new Set(photoIds.map((id) => sanitizeId(id, 'ph')))
  );
  if (safePhotoIds.length === 0) return Promise.resolve();
  const deleteFromVault = options?.deleteFromVault === true;

  return enqueueReportWrite(safeReportId, async () => {
    const serverDeleted = await serverDeletePhotos(
      safeReportId,
      safePhotoIds,
      deleteFromVault
    );
    if (firestoreQuotaExhausted) return;

    const photosPath = `reports/${safeReportId}/photos`;
    const CHUNK_SIZE = 200;
    for (let i = 0; i < safePhotoIds.length; i += CHUNK_SIZE) {
      const chunk = safePhotoIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const pid of chunk) {
        batch.delete(doc(db, photosPath, pid));
      }
      try {
        await batch.commit();
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
          return;
        }
        if (!serverDeleted) {
          handleFirestoreError(
            error,
            OperationType.DELETE,
            `${photosPath}/${chunk[0]}`
          );
        }
      }
    }

    const removedSet = new Set(safePhotoIds);
    try {
      const reportRef = doc(db, 'reports', safeReportId);
      const mirrorReport = publicCloudSeedMirror.reports[safeReportId];
      if (firestoreReadQuotaExhausted) {
        const currentStats = (mirrorReport?.stats as Record<string, unknown> | undefined) ?? {
          answered: 0,
          yes: 0,
          no: 0,
          na: 0,
          photoCount: 0,
        };
        await setDoc(
          reportRef,
          {
            stats: {
              answered: Number(currentStats.answered ?? 0),
              yes: Number(currentStats.yes ?? 0),
              no: Number(currentStats.no ?? 0),
              na: Number(currentStats.na ?? 0),
              photoCount: Math.max(0, Number(currentStats.photoCount ?? 0)),
            },
            photoIds: arrayRemove(...safePhotoIds),
            lastEditedByUid: uid,
            lastEditedByName: clampString(resolveCurrentAccountActorName(), 160),
            lastEditedBySessionId: CLIENT_SESSION_ID,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        const reportSnap = await getDoc(reportRef);
        if (reportSnap.exists()) {
          const d = reportSnap.data();
          const currentStats = d.stats ?? {
            answered: 0,
            yes: 0,
            no: 0,
            na: 0,
            photoCount: 0,
          };
          const hasPhotoIdArray = Array.isArray(d.photoIds);
          const remainingPhotoIds = hasPhotoIdArray
            ? (d.photoIds as string[]).filter((id) => !removedSet.has(id))
            : [];
          const nextCount = hasPhotoIdArray
            ? remainingPhotoIds.length
            : Math.max(
                0,
                Number(currentStats.photoCount ?? safePhotoIds.length) -
                  safePhotoIds.length
              );

          await updateDoc(reportRef, {
            stats: {
              answered: Number(currentStats.answered ?? 0),
              yes: Number(currentStats.yes ?? 0),
              no: Number(currentStats.no ?? 0),
              na: Number(currentStats.na ?? 0),
              photoCount: nextCount,
            },
            photoIds: arrayRemove(...safePhotoIds),
            lastEditedByUid: uid,
            lastEditedByName: clampString(resolveCurrentAccountActorName(), 160),
            lastEditedBySessionId: CLIENT_SESSION_ID,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (statsErr) {
      if (isQuotaExceededError(statsErr)) {
        markFirestoreReadQuotaExhausted();
      } else {
        console.warn('Non-fatal delete photoCount sync warning:', statsErr);
      }
    }
  });
}

/**
 * Deletes a single photo document from Firestore and updates the parent report's photoIds & photoCount.
 */
export function deleteSinglePhotoOnline(
  uid: string,
  reportId: string,
  photoId: string,
  options?: { deleteFromVault?: boolean }
): Promise<void> {
  return deletePhotosBatchOnline(uid, reportId, [photoId], options);
}

// ============================================================================
// SHARING & COLLABORATION OPERATIONS
// ============================================================================

/**
 * Backfills `photoIds` on a legacy report so invited collaborators can fetch all existing photos.
 */
async function resolveOwnerPhotoIdsForSharing(
  _uid: string,
  reportId: string
): Promise<string[]> {
  const srv = await serverFetchSingleReport(reportId);
  const srvIds = srv.photos.map((p) => p.id);
  if (firestoreReadQuotaExhausted) {
    return sanitizePhotoIdList(srvIds);
  }
  const photosPath = `reports/${reportId}/photos`;
  try {
    const snap = await getDocs(query(collection(db, photosPath), limit(100)));
    return sanitizePhotoIdList([...srvIds, ...snap.docs.map((d) => d.id)]);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markFirestoreReadQuotaExhausted();
    }
    return sanitizePhotoIdList(srvIds);
  }
}

/**
 * Updates the collaborator email lists (`sharedWithEmails` and `editorEmails`) on an owned report.
 * Also backfills `photoIds` so newly invited collaborators can view all existing photo proofs immediately.
 */
export function updateReportCollaboratorsOnline(
  uid: string,
  ownerEmail: string | null | undefined,
  ownerName: string,
  reportId: string,
  sharedWithEmails: string[],
  editorEmails: string[]
): Promise<{ sharedWithEmails: string[]; editorEmails: string[] }> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const ownerLower = ownerEmail ? normalizeEmail(ownerEmail) : '';

  const cleanShared = sanitizeEmailList(sharedWithEmails).filter(
    (e) => e !== ownerLower
  );
  const sharedSet = new Set(cleanShared);
  const cleanEditors = sanitizeEmailList(editorEmails).filter((e) =>
    sharedSet.has(e)
  );

  return enqueueReportWrite(safeReportId, async () => {
    const reportPath = `reports/${safeReportId}`;
    const reportRef = doc(db, 'reports', safeReportId);
    const photoIds = await resolveOwnerPhotoIdsForSharing(uid, safeReportId);

    const serverSaved = await serverUpsertReport(safeReportId, {
      data: {
        ownerName: clampString(ownerName, 160),
        sharedWithEmails: cleanShared,
        editorEmails: cleanEditors,
        photoIds,
      },
      merge: true,
    });

    if (!firestoreQuotaExhausted) {
      try {
        await updateDoc(reportRef, {
          ownerName: clampString(ownerName, 160),
          sharedWithEmails: cleanShared,
          editorEmails: cleanEditors,
          photoIds,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
        } else if (!serverSaved.ok) {
          handleFirestoreError(error, OperationType.UPDATE, reportPath);
        }
      }
    }

    return {
      sharedWithEmails: cleanShared,
      editorEmails: cleanEditors,
    };
  });
}

/**
 * Creates or updates a revocable shareable link (`/shareLinks/{shareId}`) and links it
 * atomically to `/reports/{reportId}`.
 */
export function createOrUpdateShareLinkOnline(
  uid: string,
  ownerName: string,
  summary: Pick<
    CloudReportSummary,
    | 'id'
    | 'documentationNo'
    | 'storeLocation'
    | 'dateOfInspection'
    | 'reportSequence'
    | 'activeShareLinkId'
    | 'sharedWithEmails'
    | 'editorEmails'
  >,
  role: 'viewer' | 'editor'
): Promise<{ shareId: string; role: 'viewer' | 'editor' }> {
  const safeReportId = sanitizeId(summary.id, 'insp');

  return enqueueReportWrite(safeReportId, async () => {
    const reportRef = doc(db, 'reports', safeReportId);
    const photoIds = await resolveOwnerPhotoIdsForSharing(uid, safeReportId);
    const cleanShared = sanitizeEmailList(summary.sharedWithEmails);
    const cleanEditors = sanitizeEmailList(summary.editorEmails);
    const safeOwnerName = clampString(ownerName || 'Inspector', 160);

    const existingLinkId = summary.activeShareLinkId;
    const shareId =
      existingLinkId && existingLinkId.length >= 16
        ? existingLinkId
        : generateSecureShareId();

    const plainShareData: Record<string, unknown> = {
      ownerId: uid,
      ownerName: safeOwnerName,
      reportId: safeReportId,
      documentationNo: clampString(
        summary.documentationNo || FORM_DOCUMENTATION_NO,
        40
      ),
      storeLocation: clampString(summary.storeLocation, 200),
      dateOfInspection: clampString(summary.dateOfInspection, 20),
      reportSequence: normalizeReportSequence(summary.reportSequence),
      role,
      active: true,
    };

    const serverShareSaved = await serverUpsertShareLink(
      shareId,
      plainShareData
    );
    await serverUpsertReport(safeReportId, {
      data: {
        ownerName: safeOwnerName,
        sharedWithEmails: cleanShared,
        editorEmails: cleanEditors,
        activeShareLinkId: shareId,
        activeShareRole: role,
        photoIds,
      },
      merge: true,
    });

    if (!firestoreQuotaExhausted) {
      const shareRef = doc(db, 'shareLinks', shareId);
      const sharePath = `shareLinks/${shareId}`;

      let linkExists = false;
      if (existingLinkId && !firestoreReadQuotaExhausted) {
        try {
          const snap = await getDoc(shareRef);
          linkExists = snap.exists();
        } catch (err) {
          if (isQuotaExceededError(err)) {
            markFirestoreReadQuotaExhausted();
          }
          linkExists = false;
        }
      }

      if (!firestoreQuotaExhausted) {
        const batch = writeBatch(db);

        if (linkExists) {
          batch.update(shareRef, {
            ...plainShareData,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(
            shareRef,
            {
              ...plainShareData,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }

        batch.set(
          reportRef,
          {
            ownerName: safeOwnerName,
            sharedWithEmails: cleanShared,
            editorEmails: cleanEditors,
            activeShareLinkId: shareId,
            activeShareRole: role,
            photoIds,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        try {
          await batch.commit();
        } catch (error) {
          if (isQuotaExceededError(error)) {
            markFirestoreQuotaExhausted();
          } else if (!serverShareSaved) {
            handleFirestoreError(error, OperationType.WRITE, sharePath);
          }
        }
      }
    }

    return { shareId, role };
  });
}

/**
 * Revokes an active share link atomically (disables `/shareLinks/{shareId}` and clears
 * `activeShareLinkId` on `/reports/{reportId}` so nobody new can join via the link).
 */
export function revokeShareLinkOnline(
  reportId: string,
  shareLinkId: string
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const safeShareId = sanitizeId(shareLinkId, 'shr');

  return enqueueReportWrite(safeReportId, async () => {
    await serverUpsertReport(safeReportId, {
      data: {
        activeShareLinkId: null,
        activeShareRole: 'none',
      },
      merge: true,
    });
    await serverUpsertShareLink(safeShareId, { active: false });

    if (firestoreQuotaExhausted) return;

    const batch = writeBatch(db);
    batch.update(doc(db, 'reports', safeReportId), {
      activeShareLinkId: null,
      activeShareRole: 'none',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'shareLinks', safeShareId), {
      active: false,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      if (isQuotaExceededError(error)) {
        markFirestoreQuotaExhausted();
        return;
      }
      try {
        await updateDoc(doc(db, 'reports', safeReportId), {
          activeShareLinkId: null,
          activeShareRole: 'none',
          updatedAt: serverTimestamp(),
        });
      } catch (err2) {
        if (isQuotaExceededError(err2)) {
          markFirestoreQuotaExhausted();
          return;
        }
      }
      console.warn('[RevokeShareLink] Non-fatal shareLink doc note:', error);
    }
  });
}

/**
 * Fetches metadata preview for a shareable link (`/shareLinks/{shareId}`).
 */
export async function getShareLinkPreviewOnline(
  shareId: string
): Promise<ShareLinkPreview | null> {
  if (!VALID_ID_REGEX.test(shareId)) return null;
  const path = `shareLinks/${shareId}`;

  const srv = await serverGetShareLink(shareId);
  if (!firestoreReadQuotaExhausted) {
    try {
      const snap = await getDoc(doc(db, 'shareLinks', shareId));
      if (snap.exists()) {
        const d = snap.data();
        return {
          shareId: snap.id,
          ownerId: String(d.ownerId ?? ''),
          ownerName: String(d.ownerName ?? 'Inspector'),
          reportId: String(d.reportId ?? ''),
          documentationNo: String(d.documentationNo ?? FORM_DOCUMENTATION_NO),
          storeLocation: String(d.storeLocation ?? ''),
          dateOfInspection: String(d.dateOfInspection ?? ''),
          reportSequence: parseOptionalSequence(d.reportSequence),
          role: d.role === 'editor' ? 'editor' : 'viewer',
          active: Boolean(d.active),
        };
      }
    } catch (error) {
      if (isQuotaExceededError(error)) {
        markFirestoreReadQuotaExhausted();
      } else if (!srv) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  }

  if (srv) {
    return {
      shareId,
      ownerId: String(srv.ownerId ?? ''),
      ownerName: String(srv.ownerName ?? 'Inspector'),
      reportId: String(srv.reportId ?? ''),
      documentationNo: String(srv.documentationNo ?? FORM_DOCUMENTATION_NO),
      storeLocation: String(srv.storeLocation ?? ''),
      dateOfInspection: String(srv.dateOfInspection ?? ''),
      reportSequence: parseOptionalSequence(srv.reportSequence),
      role: srv.role === 'editor' ? 'editor' : 'viewer',
      active: Boolean(srv.active),
    };
  }
  return null;
}

/**
 * Claims an active share link for the currently signed-in verified user and returns the target reportId.
 * If the user already owns or has access to the report, skips the write cleanly.
 */
export async function claimShareLinkOnline(
  uid: string,
  userEmail: string,
  shareId: string
): Promise<{ reportId: string; role: 'viewer' | 'editor'; alreadyMember: boolean }> {
  const preview = await getShareLinkPreviewOnline(shareId);
  if (!preview || !preview.active) {
    throw new Error(
      'This share link is invalid or has been revoked by the report owner.'
    );
  }

  const lowerEmail = normalizeEmail(userEmail);
  if (!isValidEmailAddress(lowerEmail)) {
    throw new Error('A verified Google account email is required to open shared reports.');
  }

  if (preview.ownerId === uid) {
    return { reportId: preview.reportId, role: 'editor', alreadyMember: true };
  }

  const claimProof = `${shareId}_${uid}`;
  const serverSaved = await serverUpsertReport(preview.reportId, {
    data: { lastClaimedShareLinkId: claimProof },
    merge: true,
    unionSharedWithEmails: [lowerEmail],
    ...(preview.role === 'editor' ? { unionEditorEmails: [lowerEmail] } : {}),
  });

  if (!firestoreQuotaExhausted) {
    const reportPath = `reports/${preview.reportId}`;
    const reportRef = doc(db, 'reports', preview.reportId);

    if (!firestoreReadQuotaExhausted) {
      try {
        const existingSnap = await getDoc(reportRef);
        if (existingSnap.exists()) {
          return {
            reportId: preview.reportId,
            role: preview.role,
            alreadyMember: true,
          };
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          markFirestoreReadQuotaExhausted();
        }
      }
    }

    if (!firestoreQuotaExhausted) {
      const claimPatch: Record<string, unknown> = {
        sharedWithEmails: arrayUnion(lowerEmail),
        lastClaimedShareLinkId: claimProof,
        updatedAt: serverTimestamp(),
      };
      if (preview.role === 'editor') {
        claimPatch.editorEmails = arrayUnion(lowerEmail);
      }

      try {
        await updateDoc(reportRef, claimPatch);
      } catch (error) {
        if (isQuotaExceededError(error)) {
          markFirestoreQuotaExhausted();
        } else if (!serverSaved.ok) {
          handleFirestoreError(error, OperationType.UPDATE, reportPath);
        }
      }
    }
  }

  return {
    reportId: preview.reportId,
    role: preview.role,
    alreadyMember: false,
  };
}

/**
 * Allows a collaborator to leave a shared report by removing only their own email.
 */
export async function leaveSharedReportOnline(
  userEmail: string,
  reportId: string
): Promise<void> {
  const safeReportId = sanitizeId(reportId, 'insp');
  const lowerEmail = normalizeEmail(userEmail);
  const reportPath = `reports/${safeReportId}`;

  const serverSaved = await serverUpsertReport(safeReportId, {
    data: {},
    merge: true,
    removeSharedWithEmails: [lowerEmail],
    removeEditorEmails: [lowerEmail],
  });

  if (firestoreQuotaExhausted) return;

  try {
    await updateDoc(doc(db, 'reports', safeReportId), {
      sharedWithEmails: arrayRemove(lowerEmail),
      editorEmails: arrayRemove(lowerEmail),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isQuotaExceededError(error)) {
      markFirestoreQuotaExhausted();
    } else if (!serverSaved.ok) {
      handleFirestoreError(error, OperationType.UPDATE, reportPath);
    }
  }
}

/**
 * Duplicates a report (owned or shared) into a brand-new independent report owned by `uid`,
 * including fresh copies of all attached photos.
 */
export async function duplicateReportOnline(
  uid: string,
  actorName: string,
  source: InspectionReport,
  options?: { nextReportSequence?: number }
): Promise<InspectionReport> {
  const newReportId = `insp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const clonedResponses: Record<number, ItemResponse> = {};

  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = source.responses[item.number] ?? createEmptyResponse();
    clonedResponses[item.number] = {
      complied: r.complied,
      deviation: r.deviation,
      correctiveAction: r.correctiveAction,
      photos: r.photos.map((ph, idx) => ({
        ...ph,
        id: sanitizeId(`ph-${Date.now()}-${item.number}-${idx}-${Math.random().toString(36).slice(2, 6)}`, 'ph'),
        uploadState: 'local',
        uploadError: undefined,
        uploadErrorCode: undefined,
      })),
    };
  }

  const nextSequence = normalizeReportSequence(
    options?.nextReportSequence ??
      normalizeReportSequence(source.meta.reportSequence) + 1
  );

  const draftCopy: InspectionReport = {
    id: newReportId,
    updatedAt: new Date().toISOString(),
    meta: {
      ...source.meta,
      reportSequence: nextSequence,
    },
    responses: clonedResponses,
    signOffs: {
      performedBy: { ...source.signOffs.performedBy },
      acknowledgedBy: { ...source.signOffs.acknowledgedBy },
      notedBy: { ...source.signOffs.notedBy },
      reviewedBy: { ...source.signOffs.reviewedBy },
      approvedBy: { ...source.signOffs.approvedBy },
    },
  };

  const { report: saved } = await saveReportOnline(uid, draftCopy, {
    actorName,
    reportOwnerId: uid,
    nextSyncVersion: 1,
  });
  return saved;
}

/**
 * Builds the canonical shareable URL for a share link token or direct report link.
 */
export function buildShareUrl(params: { shareId?: string; reportId?: string }): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.delete('share');
  url.searchParams.delete('report');
  if (params.shareId) {
    url.searchParams.set('share', params.shareId);
  } else if (params.reportId) {
    url.searchParams.set('report', params.reportId);
  }
  return url.toString();
}

/**
 * Merges incoming real-time remote report data (`rawData`) into the active `InspectionReport`
 * while preserving any fields currently being edited locally (`dirtyItems`, `dirtyMeta`, `dirtySignOffKeys`)
 * and preserving loaded photo objects on each checklist item.
 */
export function applyRemoteRawDataToReport(
  current: InspectionReport,
  rawData: Record<string, unknown>,
  dirty: {
    full: boolean;
    meta: boolean;
    items: Set<number>;
    signOffKeys: Set<SignOffRoleKey>;
  }
): {
  merged: InspectionReport;
  changed: boolean;
  changedItemNumbers: number[];
  changedMeta: boolean;
  changedSignOffKeys: SignOffRoleKey[];
} {
  if (dirty.full) {
    return {
      merged: current,
      changed: false,
      changedItemNumbers: [],
      changedMeta: false,
      changedSignOffKeys: [],
    };
  }

  let changed = false;
  let changedMeta = false;
  const changedItemNumbers: number[] = [];
  const changedSignOffKeys: SignOffRoleKey[] = [];
  let nextMeta = current.meta;

  if (!dirty.meta) {
    const candidateMeta = {
      documentationNo: String(
        rawData.documentationNo ?? current.meta.documentationNo ?? FORM_DOCUMENTATION_NO
      ),
      revisionNo: String(
        rawData.revisionNo ?? current.meta.revisionNo ?? FORM_REVISION_NO
      ),
      dateOfInspection: String(
        rawData.dateOfInspection ?? current.meta.dateOfInspection ?? ''
      ),
      storeLocation: String(
        rawData.storeLocation ?? current.meta.storeLocation ?? ''
      ),
      reportSequence:
        parseOptionalSequence(rawData.reportSequence) ??
        current.meta.reportSequence,
      timeOfInspection: String(
        rawData.timeOfInspection ?? current.meta.timeOfInspection ?? ''
      ),
      timeOfInspectionEnded: String(
        rawData.timeOfInspectionEnded ?? current.meta.timeOfInspectionEnded ?? ''
      ),
      inspectedBy: String(
        rawData.inspectedBy ?? current.meta.inspectedBy ?? ''
      ),
    };

    if (
      candidateMeta.dateOfInspection !== current.meta.dateOfInspection ||
      candidateMeta.storeLocation !== current.meta.storeLocation ||
      candidateMeta.reportSequence !== current.meta.reportSequence ||
      candidateMeta.timeOfInspection !== current.meta.timeOfInspection ||
      candidateMeta.timeOfInspectionEnded !== current.meta.timeOfInspectionEnded ||
      candidateMeta.inspectedBy !== current.meta.inspectedBy
    ) {
      nextMeta = candidateMeta;
      changed = true;
      changedMeta = true;
    }
  }

  const rawResponses = (rawData.responses ?? {}) as Record<
    string,
    { complied?: ComplianceStatus; deviation?: string; correctiveAction?: string }
  >;

  const nextResponses: Record<number, ItemResponse> = { ...current.responses };
  for (const item of ALL_CHECKLIST_ITEMS) {
    if (dirty.items.has(item.number)) continue;
    const remoteItem = rawResponses[String(item.number)];
    if (!remoteItem) continue;
    const currItem = current.responses[item.number] ?? createEmptyResponse();
    const remoteComplied = sanitizeComplied(remoteItem.complied);
    const remoteDeviation = String(remoteItem.deviation ?? '');
    const remoteAction = String(remoteItem.correctiveAction ?? '');

    if (
      currItem.complied !== remoteComplied ||
      currItem.deviation !== remoteDeviation ||
      currItem.correctiveAction !== remoteAction
    ) {
      nextResponses[item.number] = {
        ...currItem,
        complied: remoteComplied,
        deviation: remoteDeviation,
        correctiveAction: remoteAction,
      };
      changed = true;
      changedItemNumbers.push(item.number);
    }
  }

  const rawSignOffs = (rawData.signOffs ?? {}) as Record<
    string,
    { printedName?: string; date?: string; signatureDataUrl?: string | null }
  >;
  const roleKeys: SignOffRoleKey[] = [
    'performedBy',
    'acknowledgedBy',
    'notedBy',
    'reviewedBy',
    'approvedBy',
  ];
  const nextSignOffs = { ...current.signOffs };
  for (const roleKey of roleKeys) {
    if (dirty.signOffKeys.has(roleKey)) continue;
    const remoteEntry = rawSignOffs[roleKey];
    if (!remoteEntry) continue;
    const currEntry = current.signOffs[roleKey];
    const nextName = String(remoteEntry.printedName ?? '');
    const nextDate = String(remoteEntry.date ?? '');
    const nextSig = remoteEntry.signatureDataUrl ?? null;

    if (
      currEntry.printedName !== nextName ||
      currEntry.date !== nextDate ||
      currEntry.signatureDataUrl !== nextSig
    ) {
      nextSignOffs[roleKey] = {
        printedName: nextName,
        date: nextDate,
        signatureDataUrl: nextSig,
      };
      changed = true;
      changedSignOffKeys.push(roleKey);
    }
  }

  if (!changed) {
    return {
      merged: current,
      changed: false,
      changedItemNumbers: [],
      changedMeta: false,
      changedSignOffKeys: [],
    };
  }

  return {
    merged: {
      ...current,
      updatedAt: toIsoString(rawData.updatedAt ?? current.updatedAt),
      meta: nextMeta,
      responses: nextResponses,
      signOffs: nextSignOffs,
    },
    changed: true,
    changedItemNumbers,
    changedMeta,
    changedSignOffKeys,
  };
}

/**
 * Applies a live remote photo upsert/delete event directly to the active report
 * without requiring a full report round-trip.
 */
export function applyRemotePhotosEventToReport(
  current: InspectionReport,
  event: {
    action: 'upsert' | 'delete';
    addedPhotos?: Array<{ id: string; data: Record<string, unknown> }>;
    deletedPhotoIds?: string[];
  }
): { merged: InspectionReport; changed: boolean; affectedItemNumbers: number[] } {
  const nextResponses: Record<number, ItemResponse> = { ...current.responses };
  const affectedItems = new Set<number>();
  let changed = false;

  if (event.action === 'upsert' && Array.isArray(event.addedPhotos)) {
    for (const entry of event.addedPhotos) {
      if (!entry?.id || !entry.data) continue;
      const itemNum = Number(entry.data.itemNumber);
      if (!Number.isInteger(itemNum) || itemNum < 1 || itemNum > TOTAL_ITEMS_COUNT) {
        continue;
      }
      const dataUrl = typeof entry.data.dataUrl === 'string' ? entry.data.dataUrl : '';
      const curr = nextResponses[itemNum] ?? createEmptyResponse();
      const existingIdx = curr.photos.findIndex((p) => p.id === entry.id);

      if (existingIdx >= 0) {
        const existing = curr.photos[existingIdx];
        const nextCaption =
          typeof entry.data.caption === 'string'
            ? entry.data.caption
            : existing.caption;
        const nextUrl = dataUrl || existing.dataUrl;
        if (existing.caption !== nextCaption || existing.dataUrl !== nextUrl) {
          const updatedPhotos = [...curr.photos];
          updatedPhotos[existingIdx] = {
            ...existing,
            caption: nextCaption,
            dataUrl: nextUrl,
            uploadState: 'synced',
          };
          nextResponses[itemNum] = { ...curr, photos: updatedPhotos };
          affectedItems.add(itemNum);
          changed = true;
        }
      } else if (dataUrl) {
        const newPhoto: PhotoProof = {
          id: entry.id,
          dataUrl,
          caption: String(entry.data.caption ?? ''),
          capturedAt: String(entry.data.capturedAt ?? new Date().toISOString()),
          fileName: String(entry.data.fileName ?? `item-${itemNum}.jpg`),
          uploadState: 'synced',
        };
        nextResponses[itemNum] = {
          ...curr,
          photos: [...curr.photos, newPhoto],
        };
        affectedItems.add(itemNum);
        changed = true;
      }
    }
  } else if (event.action === 'delete' && Array.isArray(event.deletedPhotoIds)) {
    const deleteSet = new Set(event.deletedPhotoIds);
    for (const item of ALL_CHECKLIST_ITEMS) {
      const curr = nextResponses[item.number];
      if (!curr || curr.photos.length === 0) continue;
      const filtered = curr.photos.filter((p) => !deleteSet.has(p.id));
      if (filtered.length !== curr.photos.length) {
        nextResponses[item.number] = { ...curr, photos: filtered };
        affectedItems.add(item.number);
        changed = true;
      }
    }
  }

  if (!changed) {
    return { merged: current, changed: false, affectedItemNumbers: [] };
  }

  return {
    merged: {
      ...current,
      updatedAt: new Date().toISOString(),
      responses: nextResponses,
    },
    changed: true,
    affectedItemNumbers: Array.from(affectedItems),
  };
}

/**
 * Saves a ChecklistHistoryEntry online to both `/api/cloud/reports/:reportId/history`
 * and Firestore `reports/{reportId}/history/{historyId}`.
 * Strips base64 photo dataUrl strings from the history snapshot payload (keeping photo IDs & captions
 * which rehydrate from the Photo Vault) so history writes are lightweight and fast.
 */
export async function saveChecklistHistoryOnline(
  entry: ChecklistHistoryEntry
): Promise<boolean> {
  const safeReportId = sanitizeId(entry.reportId, 'insp');
  const safeEntryId = sanitizeId(entry.id, 'hist');
  const compactResponses: Record<string, unknown> = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = entry.snapshot.responses[item.number] ?? createEmptyResponse();
    compactResponses[String(item.number)] = {
      complied: r.complied,
      deviation: clampString(r.deviation, 2000),
      correctiveAction: clampString(r.correctiveAction, 2000),
      photoIds: r.photos.map((p) => sanitizeId(p.id, 'ph')),
      photoCaptions: Object.fromEntries(
        r.photos.map((p) => [
          sanitizeId(p.id, 'ph'),
          clampString(p.caption || '', 500),
        ])
      ),
    };
  }

  const signOffRoles: SignOffRoleKey[] = [
    'performedBy',
    'acknowledgedBy',
    'notedBy',
    'reviewedBy',
    'approvedBy',
  ];
  const snapshotSignOffs: Record<string, unknown> = {};
  for (const rk of signOffRoles) {
    const s = entry.snapshot.signOffs?.[rk];
    snapshotSignOffs[rk] = {
      printedName: clampString(s?.printedName ?? '', 160),
      date: clampString(s?.date ?? '', 20),
      hasSignature: Boolean(s?.signatureDataUrl),
    };
  }

  const payloadEntry = {
    id: safeEntryId,
    reportId: safeReportId,
    syncVersion: entry.syncVersion,
    savedAtIso: entry.savedAtIso,
    actorName: clampString(
      entry.actorName || resolveCurrentAccountActorName(),
      160
    ),
    actionLabel: clampString(entry.actionLabel, 160),
    changeSummary: clampString(entry.changeSummary, 500),
    stats: {
      answered: entry.stats.answered,
      yes: entry.stats.yes,
      no: entry.stats.no,
      na: entry.stats.na,
      photoCount: entry.stats.photoCount,
      complianceRate: entry.stats.complianceRate ?? -1,
    },
    snapshotMeta: {
      documentationNo: clampString(entry.snapshot.meta.documentationNo, 40),
      revisionNo: clampString(entry.snapshot.meta.revisionNo, 20),
      dateOfInspection: clampString(entry.snapshot.meta.dateOfInspection, 20),
      storeLocation: clampString(entry.snapshot.meta.storeLocation, 200),
      reportSequence: normalizeReportSequence(entry.snapshot.meta.reportSequence),
      timeOfInspection: clampString(entry.snapshot.meta.timeOfInspection, 20),
      timeOfInspectionEnded: clampString(
        entry.snapshot.meta.timeOfInspectionEnded ?? '',
        20
      ),
      inspectedBy: clampString(entry.snapshot.meta.inspectedBy, 160),
    },
    snapshotResponses: compactResponses,
    snapshotSignOffs,
  };

  await ensurePublicCloudSeedLoaded();
  if (!publicCloudSeedMirror.history[safeReportId]) {
    publicCloudSeedMirror.history[safeReportId] = {};
  }
  publicCloudSeedMirror.history[safeReportId][safeEntryId] = payloadEntry;
  persistPublicCloudSeedMirror();

  let serverOk = serverCloudApiUnavailable;
  if (!serverCloudApiUnavailable) {
    try {
      const res = await fetch(
        `/api/cloud/reports/${encodeURIComponent(safeReportId)}/history`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry: payloadEntry }),
        }
      );
      if (isStaticHostApiResponse(res)) {
        markServerCloudApiUnavailable();
        serverOk = true;
      } else {
        serverOk = res.ok;
      }
    } catch {
      // Offline or static host fallback
    }
  }

  let firestoreOk = false;
  if (!firestoreQuotaExhausted) {
    try {
      const histRef = doc(db, 'reports', safeReportId, 'history', safeEntryId);
      await withFirestoreTimeout(
        setDoc(histRef, payloadEntry, { merge: true }),
        15000,
        'Save checklist history'
      );
      firestoreOk = true;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreQuotaExhausted();
      }
    }
  }

  return serverOk || firestoreOk;
}

function mapRawHistoryRecordToEntry(
  raw: Record<string, unknown>,
  safeReportId: string,
  photoById: Map<string, StoredPhotoRecord>,
  fallbackSignOffs: InspectionReport['signOffs']
): ChecklistHistoryEntry {
  const statsRaw = (raw.stats ?? {}) as Record<string, unknown>;
  const metaRaw = (raw.snapshotMeta ?? {}) as Record<string, unknown>;
  const respRaw = (raw.snapshotResponses ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const signOffsRaw = (raw.snapshotSignOffs ?? {}) as Record<
    string,
    Record<string, unknown>
  >;

  const responses: Record<number, ItemResponse> = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    const itemObj = respRaw[String(item.number)];
    const photoIds = Array.isArray(itemObj?.photoIds)
      ? (itemObj.photoIds as unknown[]).map(String)
      : [];
    const captionsMap =
      itemObj?.photoCaptions && typeof itemObj.photoCaptions === 'object'
        ? (itemObj.photoCaptions as Record<string, unknown>)
        : {};
    const rehydratedPhotos: PhotoProof[] = [];
    for (const pid of photoIds) {
      const matched = photoById.get(pid);
      const captionOverride =
        typeof captionsMap[pid] === 'string'
          ? String(captionsMap[pid])
          : matched?.caption ?? '';
      if (matched) {
        rehydratedPhotos.push({
          id: matched.id,
          dataUrl: matched.dataUrl,
          caption: captionOverride,
          capturedAt: matched.capturedAt,
          fileName: matched.fileName,
          uploadState: 'synced',
        });
      }
    }
    responses[item.number] = {
      complied: sanitizeComplied(itemObj?.complied),
      deviation: String(itemObj?.deviation ?? ''),
      correctiveAction: String(itemObj?.correctiveAction ?? ''),
      photos: rehydratedPhotos,
    };
  }

  const signOffRoles: SignOffRoleKey[] = [
    'performedBy',
    'acknowledgedBy',
    'notedBy',
    'reviewedBy',
    'approvedBy',
  ];
  const mergedSignOffs: InspectionReport['signOffs'] = {
    ...fallbackSignOffs,
  };
  for (const rk of signOffRoles) {
    const rawRole = signOffsRaw[rk];
    if (rawRole && typeof rawRole === 'object') {
      const fb = fallbackSignOffs[rk];
      mergedSignOffs[rk] = {
        printedName:
          typeof rawRole.printedName === 'string'
            ? rawRole.printedName
            : fb.printedName,
        date: typeof rawRole.date === 'string' ? rawRole.date : fb.date,
        signatureDataUrl:
          rawRole.hasSignature === false ? null : fb.signatureDataUrl,
      };
    }
  }

  const rateVal = Number(statsRaw.complianceRate ?? -1);
  const savedAtIso = String(raw.savedAtIso ?? new Date().toISOString());

  return {
    id: String(raw.id ?? `hist-${Date.now()}`),
    reportId: safeReportId,
    syncVersion: clampSyncVersion(Number(raw.syncVersion ?? 1)),
    savedAtIso,
    actorName: String(raw.actorName ?? 'Inspector'),
    actionLabel: String(raw.actionLabel ?? 'Saved snapshot'),
    changeSummary: String(raw.changeSummary ?? 'Checklist snapshot saved'),
    stats: {
      answered: Number(statsRaw.answered ?? 0),
      yes: Number(statsRaw.yes ?? 0),
      no: Number(statsRaw.no ?? 0),
      na: Number(statsRaw.na ?? 0),
      photoCount: Number(statsRaw.photoCount ?? 0),
      complianceRate: rateVal >= 0 && rateVal <= 100 ? rateVal : null,
    },
    snapshot: {
      id: safeReportId,
      updatedAt: savedAtIso,
      meta: {
        documentationNo: String(
          metaRaw.documentationNo ?? FORM_DOCUMENTATION_NO
        ),
        revisionNo: String(metaRaw.revisionNo ?? FORM_REVISION_NO),
        dateOfInspection: String(metaRaw.dateOfInspection ?? ''),
        storeLocation: String(metaRaw.storeLocation ?? ''),
        reportSequence: parseOptionalSequence(metaRaw.reportSequence),
        timeOfInspection: String(metaRaw.timeOfInspection ?? ''),
        timeOfInspectionEnded: String(metaRaw.timeOfInspectionEnded ?? ''),
        inspectedBy: String(metaRaw.inspectedBy ?? ''),
      },
      responses,
      signOffs: mergedSignOffs,
    },
  };
}

export async function loadChecklistHistoryOnline(
  reportId: string,
  vaultPhotos: StoredPhotoRecord[],
  fallbackSignOffs: InspectionReport['signOffs']
): Promise<ChecklistHistoryEntry[]> {
  await ensurePublicCloudSeedLoaded();
  const safeReportId = sanitizeId(reportId, 'insp');
  const photoById = new Map(vaultPhotos.map((p) => [p.id, p]));
  const byId = new Map<string, ChecklistHistoryEntry>();

  const seedBucket = publicCloudSeedMirror.history[safeReportId] ?? {};
  for (const [hId, raw] of Object.entries(seedBucket)) {
    const entry = mapRawHistoryRecordToEntry(
      { ...raw, id: raw.id || hId },
      safeReportId,
      photoById,
      fallbackSignOffs
    );
    byId.set(entry.id, entry);
  }

  if (!serverCloudApiUnavailable) {
    try {
      const res = await fetch(
        `/api/cloud/reports/${encodeURIComponent(safeReportId)}/history`
      );
      if (isStaticHostApiResponse(res)) {
        markServerCloudApiUnavailable();
      } else if (res.ok) {
        const json = (await res.json()) as {
          history?: Array<Record<string, unknown>>;
        };
        const rawList = Array.isArray(json.history) ? json.history : [];
        if (!publicCloudSeedMirror.history[safeReportId]) {
          publicCloudSeedMirror.history[safeReportId] = {};
        }
        for (const raw of rawList) {
          const entry = mapRawHistoryRecordToEntry(
            raw,
            safeReportId,
            photoById,
            fallbackSignOffs
          );
          publicCloudSeedMirror.history[safeReportId][entry.id] = raw;
          byId.set(entry.id, entry);
        }
      }
    } catch {
      // Offline or static host fallback
    }
  }

  if (!firestoreReadQuotaExhausted) {
    try {
      const colQuery = query(
        collection(db, 'reports', safeReportId, 'history'),
        limit(100)
      );
      const snap = await withFirestoreTimeout(
        getDocs(colQuery),
        12000,
        'Load checklist history'
      );
      if (!publicCloudSeedMirror.history[safeReportId]) {
        publicCloudSeedMirror.history[safeReportId] = {};
      }
      for (const docSnap of snap.docs) {
        const raw = docSnap.data() as Record<string, unknown>;
        const entry = mapRawHistoryRecordToEntry(
          { ...raw, id: raw.id || docSnap.id },
          safeReportId,
          photoById,
          fallbackSignOffs
        );
        publicCloudSeedMirror.history[safeReportId][entry.id] = raw;
        byId.set(entry.id, entry);
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markFirestoreReadQuotaExhausted();
      }
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) =>
      (b.savedAtIso || '').localeCompare(a.savedAtIso || '') ||
      b.syncVersion - a.syncVersion
  );
}
