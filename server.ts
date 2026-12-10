import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { getOrCreateUser } from './src/db/users.ts';
import {
  sqlDeleteInspectionPhoto,
  sqlDeleteInspectionPhotoByPhotoId,
  sqlDeleteInspectionReport,
  sqlDeleteShareLink,
  sqlGetAllInspectionPhotos,
  sqlGetAllInspectionReports,
  sqlGetAllShareLinks,
  sqlGetHistoryEntriesByReportId,
  sqlGetInspectionPhotosByReportId,
  sqlGetInspectionPhotosByReportIds,
  sqlGetInspectionReportById,
  sqlGetShareLinkById,
  sqlUpsertHistoryEntry,
  sqlUpsertInspectionPhoto,
  sqlUpsertInspectionReport,
  sqlUpsertShareLink,
} from './src/db/reports.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

const TOTAL_CHECKLIST_ITEMS = 38;

// ============================================================================
// Username + PIN Account Authentication (Server-Side Hashed Verification)
// ============================================================================
type ServerAccountUsername = 'LND' | 'QA';

interface ServerAccountRecord {
  username: ServerAccountUsername;
  displayName: string;
  department: string;
  inspectorName: string;
  uid: string;
  pinSalt: Buffer;
  pinHash: Buffer;
}

function normalizeFourDigitPin(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(0, 4);
}

function hashAccountPin(pin: string, salt: Buffer): Buffer {
  return crypto.scryptSync(pin, salt, 32);
}

function createHashedAccount(
  username: ServerAccountUsername,
  displayName: string,
  department: string,
  inspectorName: string,
  uid: string,
  envPin: string | undefined,
  defaultPin: string
): ServerAccountRecord {
  const configured = normalizeFourDigitPin(envPin);
  const resolvedPin = configured.length === 4 ? configured : defaultPin;
  const pinSalt = crypto.randomBytes(16);
  const pinHash = hashAccountPin(resolvedPin, pinSalt);
  return {
    username,
    displayName,
    department,
    inspectorName,
    uid,
    pinSalt,
    pinHash,
  };
}

const SERVER_ACCOUNTS: Record<ServerAccountUsername, ServerAccountRecord> = {
  LND: createHashedAccount(
    'LND',
    'LND',
    'Learning & Development',
    'John Dave B. De Leon, FSCO',
    'account-lnd',
    process.env.ACCOUNT_LND_PIN,
    '1010'
  ),
  QA: createHashedAccount(
    'QA',
    'QA',
    'Quality Assurance',
    'Celine Joy Sanchez, FSCO',
    'account-qa',
    process.env.ACCOUNT_QA_PIN,
    '1114'
  ),
};

const DUMMY_PIN_SALT = crypto.randomBytes(16);
const DUMMY_PIN_HASH = hashAccountPin('0000', DUMMY_PIN_SALT);

function verifyAccountPinConstantTime(
  account: ServerAccountRecord | null,
  candidatePin: string
): boolean {
  const salt = account ? account.pinSalt : DUMMY_PIN_SALT;
  const expected = account ? account.pinHash : DUMMY_PIN_HASH;
  const derived = hashAccountPin(candidatePin, salt);
  const matches =
    derived.length === expected.length &&
    crypto.timingSafeEqual(derived, expected);
  return Boolean(account) && matches;
}

const AUTH_SESSION_SECRET =
  (process.env.AUTH_SESSION_SECRET && process.env.AUTH_SESSION_SECRET.trim()) ||
  crypto.randomBytes(32).toString('hex');
const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const revokedTokenDigests = new Map<string, number>();

interface SessionTokenPayload {
  sub: ServerAccountUsername;
  uid: string;
  iat: number;
  exp: number;
}

function hashTokenDigest(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [digest, exp] of revokedTokenDigests.entries()) {
    if (exp <= now) revokedTokenDigests.delete(digest);
  }
}

function signSessionToken(account: ServerAccountRecord): string {
  const now = Date.now();
  const payload: SessionTokenPayload = {
    sub: account.username,
    uid: account.uid,
    iat: now,
    exp: now + AUTH_SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signature = crypto
    .createHmac('sha256', AUTH_SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifySessionToken(
  token: string
): { account: ServerAccountRecord; payload: SessionTokenPayload } | null {
  if (!token || token.length > 1024) return null;
  pruneRevokedTokens();
  const digest = hashTokenDigest(token);
  if (revokedTokenDigests.has(digest)) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, receivedSig] = parts;
  if (!encodedPayload || !receivedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', AUTH_SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const receivedBuf = Buffer.from(receivedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    receivedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(receivedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (
      (parsed.sub !== 'LND' && parsed.sub !== 'QA') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const account = SERVER_ACCOUNTS[parsed.sub];
    if (!account) return null;
    return {
      account,
      payload: parsed as SessionTokenPayload,
    };
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+([A-Za-z0-9._-]+)$/);
  return match ? match[1] : null;
}

const AUTH_RATE_WINDOW_MS = 5 * 60 * 1000;
const AUTH_RATE_MAX_FAILURES = 15;
const authFailureAttempts = new Map<string, number[]>();

function getRateLimitKey(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isAuthRateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - AUTH_RATE_WINDOW_MS;
  const recent = (authFailureAttempts.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    authFailureAttempts.delete(key);
    return false;
  }
  authFailureAttempts.set(key, recent);
  return recent.length >= AUTH_RATE_MAX_FAILURES;
}

function recordAuthFailure(key: string): void {
  const now = Date.now();
  const cutoff = now - AUTH_RATE_WINDOW_MS;
  const recent = (authFailureAttempts.get(key) ?? []).filter((ts) => ts > cutoff);
  recent.push(now);
  authFailureAttempts.set(key, recent);
}

function clearAuthFailures(key: string): void {
  authFailureAttempts.delete(key);
}

interface ServerCloudStore {
  reports: Record<string, Record<string, unknown>>;
  photos: Record<string, Record<string, Record<string, unknown>>>;
  vaultPhotos: Record<string, Record<string, unknown>>;
  history: Record<string, Array<Record<string, unknown>>>;
  shareLinks: Record<string, Record<string, unknown>>;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isValidEntityId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    VALID_ID_REGEX.test(id) &&
    !UNSAFE_KEYS.has(id)
  );
}

function sanitizePlainObject(
  input: unknown,
  depth = 0
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || depth > 5) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (UNSAFE_KEYS.has(k) || k.length > 128) continue;
    if (
      v === null ||
      typeof v === 'string' ||
      typeof v === 'number' ||
      typeof v === 'boolean'
    ) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v
        .slice(0, 500)
        .filter(
          (item) =>
            typeof item === 'string' ||
            typeof item === 'number' ||
            typeof item === 'boolean'
        );
    } else if (typeof v === 'object') {
      out[k] = sanitizePlainObject(v, depth + 1);
    }
  }
  return out;
}

const DATA_DIR = path.join(os.tmpdir(), 'iqaf005-cloud-data');
const CLOUD_DB_FILE = path.join(DATA_DIR, 'cloud-db.json');
const PUBLIC_SEED_FILE = path.join(__dirname, 'public', 'cloud-reports-seed.json');

function loadCloudStore(): ServerCloudStore {
  try {
    const sourceFile = fs.existsSync(CLOUD_DB_FILE)
      ? CLOUD_DB_FILE
      : fs.existsSync(PUBLIC_SEED_FILE)
        ? PUBLIC_SEED_FILE
        : null;
    if (sourceFile) {
      const raw = fs.readFileSync(sourceFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ServerCloudStore>;
      const photos =
        parsed.photos && typeof parsed.photos === 'object' ? parsed.photos : {};
      const vaultPhotos: Record<string, Record<string, unknown>> =
        parsed.vaultPhotos && typeof parsed.vaultPhotos === 'object'
          ? { ...parsed.vaultPhotos }
          : {};

      // Backfill any report photos into separate vaultPhotos so existing photos are protected in vault
      for (const [repId, repPhotos] of Object.entries(photos)) {
        if (!repPhotos || typeof repPhotos !== 'object') continue;
        for (const [pid, pdata] of Object.entries(repPhotos)) {
          if (!Object.prototype.hasOwnProperty.call(vaultPhotos, pid) && pdata) {
            vaultPhotos[pid] = { ...pdata, reportId: pdata.reportId || repId };
          }
        }
      }

      return {
        reports:
          parsed.reports && typeof parsed.reports === 'object'
            ? parsed.reports
            : {},
        photos,
        vaultPhotos,
        history:
          parsed.history && typeof parsed.history === 'object'
            ? parsed.history
            : {},
        shareLinks:
          parsed.shareLinks && typeof parsed.shareLinks === 'object'
            ? parsed.shareLinks
            : {},
      };
    }
  } catch (err) {
    console.warn('[CloudStore] Starting fresh store after load warning:', err);
  }
  return {
    reports: {},
    photos: {},
    vaultPhotos: {},
    history: {},
    shareLinks: {},
  };
}

const cloudStore: ServerCloudStore = loadCloudStore();
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const sseClients = new Set<express.Response>();

function isNewerRecord(
  candidate: Record<string, unknown>,
  existing: Record<string, unknown> | undefined
): boolean {
  if (!existing) return true;
  const candVer =
    typeof candidate.syncVersion === 'number' ? candidate.syncVersion : 0;
  const existVer =
    typeof existing.syncVersion === 'number' ? existing.syncVersion : 0;
  if (candVer !== existVer) return candVer > existVer;
  const candUpdated =
    typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '';
  const existUpdated =
    typeof existing.updatedAt === 'string' ? existing.updatedAt : '';
  return candUpdated >= existUpdated;
}

async function runSqlWithRetry(
  label: string,
  fn: () => Promise<unknown>
): Promise<void> {
  try {
    await fn();
  } catch (firstErr) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    try {
      await fn();
    } catch (retryErr) {
      console.error(`[CloudSQL] ${label} failed after retry:`, retryErr ?? firstErr);
    }
  }
}

async function awaitBounded(
  tasks: Promise<unknown>[],
  timeoutMs = 4000
): Promise<boolean> {
  if (tasks.length === 0) return true;
  const all = Promise.allSettled(tasks).then(() => true);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const finishedInTime = await Promise.race([all, timeout]);
  if (timer) clearTimeout(timer);
  return finishedInTime;
}

async function hydrateCloudStoreFromSql(): Promise<void> {
  try {
    const [sqlReports, sqlPhotos, sqlShareLinks] = await Promise.all([
      sqlGetAllInspectionReports(),
      sqlGetAllInspectionPhotos(),
      sqlGetAllShareLinks(),
    ]);
    for (const item of sqlReports) {
      const existing = Object.prototype.hasOwnProperty.call(
        cloudStore.reports,
        item.id
      )
        ? cloudStore.reports[item.id]
        : undefined;
      if (isNewerRecord(item.data, existing)) {
        cloudStore.reports[item.id] = item.data;
      }
    }
    for (const ph of sqlPhotos) {
      if (ph.reportId && ph.reportId !== 'vault') {
        if (!Object.prototype.hasOwnProperty.call(cloudStore.photos, ph.reportId)) {
          cloudStore.photos[ph.reportId] = {};
        }
        const existingPhoto = cloudStore.photos[ph.reportId][ph.id];
        if (isNewerRecord(ph.data, existingPhoto)) {
          cloudStore.photos[ph.reportId][ph.id] = ph.data;
        }
      }
      const existingVault = cloudStore.vaultPhotos[ph.id];
      if (isNewerRecord(ph.data, existingVault)) {
        cloudStore.vaultPhotos[ph.id] = {
          ...ph.data,
          reportId: ph.data.reportId || ph.reportId || 'vault',
        };
      }
    }
    // Reconcile report photoIds & stats.photoCount with hydrated photos
    for (const [reportId, photosMap] of Object.entries(cloudStore.photos)) {
      const rep = cloudStore.reports[reportId];
      if (!rep) continue;
      const existingIds = Array.isArray(rep.photoIds)
        ? (rep.photoIds as unknown[]).filter(isValidEntityId)
        : [];
      const mergedIds = Array.from(
        new Set([...existingIds, ...Object.keys(photosMap)])
      ).slice(0, 250);
      rep.photoIds = mergedIds;
      const prevStats =
        rep.stats && typeof rep.stats === 'object'
          ? (rep.stats as Record<string, unknown>)
          : {};
      rep.stats = {
        ...prevStats,
        photoCount: Math.max(mergedIds.length, Object.keys(photosMap).length),
      };
    }
    for (const link of sqlShareLinks) {
      if (!Object.prototype.hasOwnProperty.call(cloudStore.shareLinks, link.shareId)) {
        cloudStore.shareLinks[link.shareId] = link.data;
      }
    }
    if (sqlReports.length > 0 || sqlPhotos.length > 0) {
      schedulePersistCloudStore();
    }
  } catch (err) {
    console.warn('[CloudStore] Startup Cloud SQL hydration notice:', err);
  }
}

const INSPECTOR_COLORS = [
  '#059669', // emerald
  '#2563eb', // blue
  '#7c3aed', // violet
  '#d97706', // amber
  '#e11d48', // rose
  '#0891b2', // cyan
  '#4f46e5', // indigo
  '#0d9488', // teal
];

function colorForSession(sessionId: string): string {
  let hash = 0;
  for (let i = 0; i < sessionId.length; i++) {
    hash = (hash * 31 + sessionId.charCodeAt(i)) >>> 0;
  }
  return INSPECTOR_COLORS[hash % INSPECTOR_COLORS.length];
}

interface ConnectedWsClient {
  ws: WebSocket;
  sessionId: string;
  inspectorName: string;
  email: string;
  color: string;
  reportId: string | null;
  activeItemNumber: number | null;
  activeSectionCode: string | null;
  lastSeenAt: string;
}

const wsClients = new Set<ConnectedWsClient>();

function sendWsJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed socket
  }
}

function broadcastWsToRoom(
  reportId: string,
  payload: Record<string, unknown>,
  excludeSessionId?: string
): void {
  const serialized = JSON.stringify(payload);
  for (const client of Array.from(wsClients)) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      wsClients.delete(client);
      continue;
    }
    if (client.reportId !== reportId) continue;
    if (excludeSessionId && client.sessionId === excludeSessionId) continue;
    try {
      client.ws.send(serialized);
    } catch {
      wsClients.delete(client);
    }
  }
}

function broadcastWsAll(payload: Record<string, unknown>): void {
  const serialized = JSON.stringify(payload);
  for (const client of Array.from(wsClients)) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      wsClients.delete(client);
      continue;
    }
    try {
      client.ws.send(serialized);
    } catch {
      wsClients.delete(client);
    }
  }
}

function broadcastRoomPresence(reportId: string): void {
  if (!reportId) return;
  const bySession = new Map<
    string,
    {
      sessionId: string;
      inspectorName: string;
      email: string;
      color: string;
      reportId: string;
      activeItemNumber: number | null;
      activeSectionCode: string | null;
      lastSeenAt: string;
    }
  >();

  for (const client of Array.from(wsClients)) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      wsClients.delete(client);
      continue;
    }
    if (client.reportId !== reportId) continue;
    bySession.set(client.sessionId, {
      sessionId: client.sessionId,
      inspectorName: client.inspectorName,
      email: client.email,
      color: client.color,
      reportId,
      activeItemNumber: client.activeItemNumber,
      activeSectionCode: client.activeSectionCode,
      lastSeenAt: client.lastSeenAt,
    });
  }

  broadcastWsToRoom(reportId, {
    type: 'presence:update',
    reportId,
    inspectors: Array.from(bySession.values()),
  });
}

function broadcastCloudEvent(payload: {
  type: 'report' | 'photos' | 'vault' | 'history';
  reportId?: string;
  updatedAt: string;
}): void {
  const message = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of Array.from(sseClients)) {
    try {
      client.write(message);
    } catch {
      sseClients.delete(client);
    }
  }
}

function persistCloudStoreSync(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = JSON.stringify(cloudStore);
    const tmpFile = `${CLOUD_DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    fs.renameSync(tmpFile, CLOUD_DB_FILE);

    const publicDir = path.dirname(PUBLIC_SEED_FILE);
    if (fs.existsSync(publicDir)) {
      const tmpSeed = `${PUBLIC_SEED_FILE}.tmp`;
      fs.writeFileSync(tmpSeed, serialized, 'utf8');
      fs.renameSync(tmpSeed, PUBLIC_SEED_FILE);
    }
  } catch (err) {
    console.error('[CloudStore] Failed to persist cloud store:', err);
  }
}

function schedulePersistCloudStore(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistCloudStoreSync();
  }, 100);
}

const META_KEYS = [
  'documentationNo',
  'revisionNo',
  'dateOfInspection',
  'storeLocation',
  'reportSequence',
  'timeOfInspection',
  'timeOfInspectionEnded',
  'inspectedBy',
] as const;

function recomputeAuthoritativeStats(
  responsesRaw: unknown,
  photoIdsCount: number,
  reportPhotosCount: number
): {
  answered: number;
  yes: number;
  no: number;
  na: number;
  photoCount: number;
} {
  let answered = 0;
  let yes = 0;
  let no = 0;
  let na = 0;
  if (responsesRaw && typeof responsesRaw === 'object') {
    for (let i = 1; i <= TOTAL_CHECKLIST_ITEMS; i++) {
      const entry = (responsesRaw as Record<string, unknown>)[String(i)];
      if (!entry || typeof entry !== 'object') continue;
      const complied = (entry as Record<string, unknown>).complied;
      if (complied === 'Yes') {
        answered++;
        yes++;
      } else if (complied === 'No') {
        answered++;
        no++;
      } else if (complied === 'N/A') {
        answered++;
        na++;
      }
    }
  }
  return {
    answered,
    yes,
    no,
    na,
    photoCount: Math.max(photoIdsCount, reportPhotosCount),
  };
}

function applyAuthoritativeReportUpsert(
  reportId: string,
  body: Record<string, unknown>,
  senderSessionId?: string
): {
  merged: Record<string, unknown>;
  updatedAt: string;
  syncVersion: number;
  changedItemNumbers: number[];
  changedMeta: boolean;
  changedSignOffKeys: string[];
  sessionId: string;
  editorName: string;
  sqlPromise: Promise<void>;
} {
  const incomingData = sanitizePlainObject(body.data);
  const shouldMerge = body.merge !== false;
  const nowIso = new Date().toISOString();

  const existing =
    shouldMerge &&
    Object.prototype.hasOwnProperty.call(cloudStore.reports, reportId)
      ? cloudStore.reports[reportId]
      : null;

  const changedItemNumbers: number[] = [];
  const changedSignOffKeys: string[] = [];
  let changedMeta = false;

  for (const mk of META_KEYS) {
    if (
      Object.prototype.hasOwnProperty.call(incomingData, mk) &&
      (!existing || existing[mk] !== incomingData[mk])
    ) {
      changedMeta = true;
    }
  }

  const merged: Record<string, unknown> = existing
    ? { ...existing, ...incomingData }
    : { ...incomingData, createdAt: incomingData.createdAt || nowIso };

  if (
    incomingData.responses &&
    typeof incomingData.responses === 'object'
  ) {
    const existingResponses =
      existing && existing.responses && typeof existing.responses === 'object'
        ? (existing.responses as Record<string, unknown>)
        : {};
    const incomingResponses = incomingData.responses as Record<string, unknown>;
    const nextResponses: Record<string, unknown> = { ...existingResponses };

    for (const [k, v] of Object.entries(incomingResponses)) {
      const itemNum = Number(k);
      if (
        !Number.isInteger(itemNum) ||
        itemNum < 1 ||
        itemNum > TOTAL_CHECKLIST_ITEMS ||
        !v ||
        typeof v !== 'object'
      ) {
        continue;
      }
      const prevEntry = existingResponses[k] as
        | Record<string, unknown>
        | undefined;
      const nextEntry = v as Record<string, unknown>;
      if (
        !prevEntry ||
        prevEntry.complied !== nextEntry.complied ||
        prevEntry.deviation !== nextEntry.deviation ||
        prevEntry.correctiveAction !== nextEntry.correctiveAction
      ) {
        changedItemNumbers.push(itemNum);
      }
      nextResponses[k] = nextEntry;
    }
    merged.responses = nextResponses;
  }

  if (incomingData.signOffs && typeof incomingData.signOffs === 'object') {
    const existingSignOffs =
      existing && existing.signOffs && typeof existing.signOffs === 'object'
        ? (existing.signOffs as Record<string, unknown>)
        : {};
    const incomingSignOffs = incomingData.signOffs as Record<string, unknown>;
    const nextSignOffs: Record<string, unknown> = { ...existingSignOffs };

    for (const [roleKey, v] of Object.entries(incomingSignOffs)) {
      if (!v || typeof v !== 'object') continue;
      const prevEntry = existingSignOffs[roleKey] as
        | Record<string, unknown>
        | undefined;
      const nextEntry = v as Record<string, unknown>;
      if (
        !prevEntry ||
        prevEntry.printedName !== nextEntry.printedName ||
        prevEntry.date !== nextEntry.date ||
        prevEntry.signatureDataUrl !== nextEntry.signatureDataUrl
      ) {
        changedSignOffKeys.push(roleKey);
      }
      nextSignOffs[roleKey] = nextEntry;
    }
    merged.signOffs = nextSignOffs;
  }

  const currentPhotoIds = new Set<string>(
    Array.isArray(merged.photoIds)
      ? (merged.photoIds as unknown[]).filter(isValidEntityId)
      : Array.isArray(existing?.photoIds)
        ? (existing.photoIds as unknown[]).filter(isValidEntityId)
        : []
  );

  if (Array.isArray(body.unionPhotoIds)) {
    for (const pid of body.unionPhotoIds) {
      if (isValidEntityId(pid)) currentPhotoIds.add(pid);
    }
  }
  if (Array.isArray(body.removePhotoIds)) {
    for (const pid of body.removePhotoIds) {
      if (typeof pid === 'string') currentPhotoIds.delete(pid);
    }
  }
  if (Array.isArray(body.unionSharedWithEmails)) {
    const emails = new Set<string>(
      Array.isArray(merged.sharedWithEmails)
        ? (merged.sharedWithEmails as unknown[]).map(String)
        : []
    );
    for (const em of body.unionSharedWithEmails) {
      if (typeof em === 'string' && em.length <= 254) emails.add(em);
    }
    merged.sharedWithEmails = Array.from(emails);
  }
  if (Array.isArray(body.removeSharedWithEmails)) {
    const rem = new Set(body.removeSharedWithEmails.map(String));
    merged.sharedWithEmails = (
      Array.isArray(merged.sharedWithEmails) ? merged.sharedWithEmails : []
    ).filter((e) => !rem.has(String(e)));
  }
  if (Array.isArray(body.unionEditorEmails)) {
    const emails = new Set<string>(
      Array.isArray(merged.editorEmails)
        ? (merged.editorEmails as unknown[]).map(String)
        : []
    );
    for (const em of body.unionEditorEmails) {
      if (typeof em === 'string' && em.length <= 254) emails.add(em);
    }
    merged.editorEmails = Array.from(emails);
  }
  if (Array.isArray(body.removeEditorEmails)) {
    const rem = new Set(body.removeEditorEmails.map(String));
    merged.editorEmails = (
      Array.isArray(merged.editorEmails) ? merged.editorEmails : []
    ).filter((e) => !rem.has(String(e)));
  }

  merged.photoIds = Array.from(currentPhotoIds).slice(0, 250);

  // Server-authoritative monotonic syncVersion prevents concurrent inspector version collisions
  const prevVersion =
    typeof existing?.syncVersion === 'number' &&
    Number.isFinite(existing.syncVersion)
      ? Math.max(1, Math.floor(existing.syncVersion))
      : 0;
  const incomingVersion =
    typeof incomingData.syncVersion === 'number' &&
    Number.isFinite(incomingData.syncVersion)
      ? Math.max(1, Math.floor(incomingData.syncVersion))
      : 1;
  const nextSyncVersion = existing
    ? Math.min(1_000_000, Math.max(prevVersion, incomingVersion - 1) + 1)
    : incomingVersion;
  merged.syncVersion = nextSyncVersion;

  const reportPhotosCount = Object.prototype.hasOwnProperty.call(
    cloudStore.photos,
    reportId
  )
    ? Object.keys(cloudStore.photos[reportId]).length
    : 0;
  merged.stats = recomputeAuthoritativeStats(
    merged.responses,
    (merged.photoIds as string[]).length,
    reportPhotosCount
  );

  const resolvedSessionId =
    senderSessionId ||
    (typeof body.sessionId === 'string' && body.sessionId) ||
    (typeof incomingData.lastEditedBySessionId === 'string' &&
      incomingData.lastEditedBySessionId) ||
    '';
  if (resolvedSessionId) {
    merged.lastEditedBySessionId = resolvedSessionId;
  }

  const editorName =
    (typeof body.editorName === 'string' && body.editorName.trim()) ||
    (typeof incomingData.lastEditedByName === 'string' &&
      incomingData.lastEditedByName.trim()) ||
    (typeof merged.lastEditedByName === 'string' &&
      merged.lastEditedByName.trim()) ||
    'Inspector';

  merged.updatedAt = nowIso;
  cloudStore.reports[reportId] = merged;
  schedulePersistCloudStore();

  // Build minimal delta payload for instant WebSocket broadcast to other inspectors in this room
  const deltaData: Record<string, unknown> = {
    syncVersion: nextSyncVersion,
    updatedAt: nowIso,
    stats: merged.stats,
    photoIds: merged.photoIds,
    lastEditedByUid: merged.lastEditedByUid,
    lastEditedByName: editorName,
    lastEditedBySessionId: resolvedSessionId,
    ownerId: merged.ownerId,
    ownerName: merged.ownerName,
    sharedWithEmails: merged.sharedWithEmails ?? [],
    editorEmails: merged.editorEmails ?? [],
    activeShareLinkId: merged.activeShareLinkId ?? null,
    activeShareRole: merged.activeShareRole ?? 'none',
  };
  if (changedMeta || !existing) {
    for (const mk of META_KEYS) {
      if (merged[mk] !== undefined) deltaData[mk] = merged[mk];
    }
  }
  if (changedItemNumbers.length > 0 && merged.responses) {
    const respDelta: Record<string, unknown> = {};
    const allResp = merged.responses as Record<string, unknown>;
    for (const num of changedItemNumbers) {
      if (allResp[String(num)]) {
        respDelta[String(num)] = allResp[String(num)];
      }
    }
    deltaData.responses = respDelta;
  }
  if (changedSignOffKeys.length > 0 && merged.signOffs) {
    const sigDelta: Record<string, unknown> = {};
    const allSig = merged.signOffs as Record<string, unknown>;
    for (const rk of changedSignOffKeys) {
      if (allSig[rk]) {
        sigDelta[rk] = allSig[rk];
      }
    }
    deltaData.signOffs = sigDelta;
  }

  broadcastWsToRoom(
    reportId,
    {
      type: 'report:delta',
      reportId,
      sessionId: resolvedSessionId,
      editorName,
      editorColor: colorForSession(resolvedSessionId || editorName),
      syncVersion: nextSyncVersion,
      updatedAt: nowIso,
      changedItemNumbers,
      changedMeta,
      changedSignOffKeys,
      data: deltaData,
    },
    resolvedSessionId || undefined
  );

  // Also broadcast lightweight summary update to all clients for live Reports Library & Dashboard
  const summaryData: Record<string, unknown> = { ...merged };
  delete summaryData.responses;
  delete summaryData.signOffs;
  broadcastWsAll({
    type: 'library:report_updated',
    reportId,
    updatedAt: nowIso,
    data: summaryData,
  });

  broadcastCloudEvent({ type: 'report', reportId, updatedAt: nowIso });

  const sqlPromise = runSqlWithRetry(`upsert report ${reportId}`, () =>
    sqlUpsertInspectionReport(reportId, merged)
  );

  return {
    merged,
    updatedAt: nowIso,
    syncVersion: nextSyncVersion,
    changedItemNumbers,
    changedMeta,
    changedSignOffKeys,
    sessionId: resolvedSessionId,
    editorName,
    sqlPromise,
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(
        request.url || '/',
        `http://${request.headers.host || 'localhost'}`
      );
      if (reqUrl.pathname === '/ws/realtime') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const client: ConnectedWsClient = {
      ws,
      sessionId: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      inspectorName: 'Inspector',
      email: '',
      color: INSPECTOR_COLORS[0],
      reportId: null,
      activeItemNumber: null,
      activeSectionCode: null,
      lastSeenAt: new Date().toISOString(),
    };
    wsClients.add(client);

    ws.on('message', (rawBuf) => {
      client.lastSeenAt = new Date().toISOString();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'ping') {
        sendWsJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'presence:join') {
        const nextReportId = isValidEntityId(msg.reportId)
          ? msg.reportId
          : null;
        const prevReportId = client.reportId;

        if (typeof msg.sessionId === 'string' && msg.sessionId.trim()) {
          client.sessionId = msg.sessionId.trim().slice(0, 128);
        }
        if (typeof msg.inspectorName === 'string' && msg.inspectorName.trim()) {
          client.inspectorName = msg.inspectorName.trim().slice(0, 120);
        }
        if (typeof msg.email === 'string') {
          client.email = msg.email.trim().slice(0, 200);
        }
        client.color = colorForSession(client.sessionId);
        client.reportId = nextReportId;
        client.activeItemNumber =
          typeof msg.activeItemNumber === 'number' &&
          Number.isInteger(msg.activeItemNumber)
            ? msg.activeItemNumber
            : null;
        client.activeSectionCode =
          typeof msg.activeSectionCode === 'string'
            ? msg.activeSectionCode.slice(0, 10)
            : null;

        if (prevReportId && prevReportId !== nextReportId) {
          broadcastRoomPresence(prevReportId);
        }
        if (nextReportId) {
          broadcastRoomPresence(nextReportId);

          // Send immediate authoritative report state on join/reconnect
          const reportData = Object.prototype.hasOwnProperty.call(
            cloudStore.reports,
            nextReportId
          )
            ? cloudStore.reports[nextReportId]
            : null;
          const reportPhotosMap = Object.prototype.hasOwnProperty.call(
            cloudStore.photos,
            nextReportId
          )
            ? cloudStore.photos[nextReportId]
            : {};
          const photos = Object.entries(reportPhotosMap).map(([id, data]) => ({
            id,
            data,
          }));
          sendWsJson(ws, {
            type: 'report:state',
            reportId: nextReportId,
            exists: Boolean(reportData),
            data: reportData,
            photos,
          });
        }
        return;
      }

      if (type === 'presence:focus') {
        if (!client.reportId) return;
        client.activeItemNumber =
          typeof msg.activeItemNumber === 'number' &&
          Number.isInteger(msg.activeItemNumber)
            ? msg.activeItemNumber
            : null;
        client.activeSectionCode =
          typeof msg.activeSectionCode === 'string'
            ? msg.activeSectionCode.slice(0, 10)
            : null;
        broadcastRoomPresence(client.reportId);
        return;
      }

      if (type === 'report:sync_request') {
        const targetId = isValidEntityId(msg.reportId)
          ? msg.reportId
          : client.reportId;
        if (!targetId) return;
        const reportData = Object.prototype.hasOwnProperty.call(
          cloudStore.reports,
          targetId
        )
          ? cloudStore.reports[targetId]
          : null;
        const reportPhotosMap = Object.prototype.hasOwnProperty.call(
          cloudStore.photos,
          targetId
        )
          ? cloudStore.photos[targetId]
          : {};
        const photos = Object.entries(reportPhotosMap).map(([id, data]) => ({
          id,
          data,
        }));
        sendWsJson(ws, {
          type: 'report:state',
          reportId: targetId,
          exists: Boolean(reportData),
          data: reportData,
          photos,
        });
        return;
      }

      if (type === 'report:patch') {
        const requestId =
          typeof msg.requestId === 'string' ? msg.requestId : '';
        const targetId = isValidEntityId(msg.reportId) ? msg.reportId : null;
        if (!targetId || !msg.data || typeof msg.data !== 'object') {
          if (requestId) {
            sendWsJson(ws, { type: 'report:ack', requestId, ok: false });
          }
          return;
        }
        const result = applyAuthoritativeReportUpsert(
          targetId,
          msg,
          client.sessionId
        );
        if (requestId) {
          sendWsJson(ws, {
            type: 'report:ack',
            requestId,
            ok: true,
            id: targetId,
            syncVersion: result.syncVersion,
            updatedAt: result.updatedAt,
            data: result.merged,
          });
        }
      }
    });

    ws.on('close', () => {
      const prevRoom = client.reportId;
      wsClients.delete(client);
      if (prevRoom) {
        broadcastRoomPresence(prevRoom);
      }
    });

    ws.on('error', () => {
      const prevRoom = client.reportId;
      wsClients.delete(client);
      if (prevRoom) {
        broadcastRoomPresence(prevRoom);
      }
    });
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Requested-With'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ==========================================================================
  // Username + PIN Account Authentication Routes
  // ==========================================================================
  app.post('/api/auth/login', (req, res) => {
    const rateKey = getRateLimitKey(req);
    if (isAuthRateLimited(rateKey)) {
      res.status(429).json({
        ok: false,
        error:
          'Too many failed sign-in attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawUsername =
      typeof body?.username === 'string'
        ? body.username.trim().toUpperCase().slice(0, 32)
        : '';
    const candidatePin = normalizeFourDigitPin(body?.pin);

    if (!rawUsername || candidatePin.length !== 4) {
      res.status(400).json({
        ok: false,
        error: 'Please enter both your username and 4-digit PIN code.',
      });
      return;
    }

    const account =
      rawUsername === 'LND' || rawUsername === 'QA'
        ? SERVER_ACCOUNTS[rawUsername]
        : null;

    if (!verifyAccountPinConstantTime(account, candidatePin) || !account) {
      recordAuthFailure(rateKey);
      res.status(401).json({
        ok: false,
        error:
          'Invalid username or PIN code. Please check your credentials and try again.',
      });
      return;
    }

    clearAuthFailures(rateKey);
    const token = signSessionToken(account);
    res.json({
      ok: true,
      token,
      account: {
        username: account.username,
        displayName: account.displayName,
        department: account.department,
        inspectorName: account.inspectorName,
        uid: account.uid,
        signedInAt: new Date().toISOString(),
      },
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const verified = verifySessionToken(token);
    if (!verified) {
      res.status(401).json({ ok: false, error: 'Invalid or expired session.' });
      return;
    }
    res.json({
      ok: true,
      account: {
        username: verified.account.username,
        displayName: verified.account.displayName,
        department: verified.account.department,
        inspectorName: verified.account.inspectorName,
        uid: verified.account.uid,
        signedInAt: new Date(verified.payload.iat).toISOString(),
      },
    });
  });

  app.post('/api/auth/verify-pin', (req, res) => {
    const rateKey = getRateLimitKey(req);
    if (isAuthRateLimited(rateKey)) {
      res.status(429).json({
        ok: false,
        error:
          'Too many failed PIN attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const verified = verifySessionToken(token);
    if (!verified) {
      res
        .status(401)
        .json({ ok: false, error: 'Session expired. Please sign in again.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const candidatePin = normalizeFourDigitPin(body?.pin);
    if (candidatePin.length !== 4) {
      res.status(400).json({
        ok: false,
        error: 'Please enter all 4 digits of your account security PIN.',
      });
      return;
    }

    if (!verifyAccountPinConstantTime(verified.account, candidatePin)) {
      recordAuthFailure(rateKey);
      res.status(401).json({
        ok: false,
        error: `Invalid PIN code for ${verified.account.username}. Deletion was blocked.`,
      });
      return;
    }

    clearAuthFailures(rateKey);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      const verified = verifySessionToken(token);
      if (verified) {
        revokedTokenDigests.set(hashTokenDigest(token), verified.payload.exp);
      }
    }
    res.json({ ok: true });
  });

  // ==========================================================================
  // Server-Side Cloud Database API (Automatic Failover & Mirror for Firestore)
  // ==========================================================================

  app.get('/api/cloud/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({ type: 'connected', updatedAt: new Date().toISOString() })}\n\n`
    );
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/users/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid || '';
      const email = req.user?.email || `${uid}@authenticated.user`;
      const userRecord = await getOrCreateUser(uid, email, req.user?.name || '');
      res.json({ ok: true, user: userRecord });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Failed to load user profile';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/cloud/reports', async (_req, res) => {
    try {
      const sqlList = await sqlGetAllInspectionReports();
      for (const item of sqlList) {
        const existing = Object.prototype.hasOwnProperty.call(
          cloudStore.reports,
          item.id
        )
          ? cloudStore.reports[item.id]
          : undefined;
        if (isNewerRecord(item.data, existing)) {
          cloudStore.reports[item.id] = item.data;
        }
      }
    } catch (err) {
      console.error('Cloud SQL fetch reports fallback:', err);
    }

    const list = Object.entries(cloudStore.reports).map(([id, data]) => ({
      id,
      data,
    }));
    res.json({ reports: list });
  });

  app.get('/api/cloud/reports/:reportId', async (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    let reportData = Object.prototype.hasOwnProperty.call(
      cloudStore.reports,
      reportId
    )
      ? cloudStore.reports[reportId]
      : null;

    try {
      const fromSql = await sqlGetInspectionReportById(reportId);
      if (fromSql && isNewerRecord(fromSql, reportData ?? undefined)) {
        cloudStore.reports[reportId] = fromSql;
        reportData = fromSql;
      }
    } catch (err) {
      console.error('Cloud SQL single report lookup fallback:', err);
    }

    if (!reportData) {
      res.json({ exists: false, id: reportId, data: null, photos: [] });
      return;
    }

    if (!Object.prototype.hasOwnProperty.call(cloudStore.photos, reportId)) {
      cloudStore.photos[reportId] = {};
    }
    const reportPhotosMap = cloudStore.photos[reportId];

    try {
      const sqlPhotos = await sqlGetInspectionPhotosByReportId(reportId);
      for (const p of sqlPhotos) {
        if (isNewerRecord(p.data, reportPhotosMap[p.id])) {
          reportPhotosMap[p.id] = p.data;
        }
      }
    } catch (err) {
      console.error('Cloud SQL photos lookup fallback:', err);
    }

    const photos = Object.entries(reportPhotosMap).map(([id, data]) => ({
      id,
      data,
    }));

    res.json({
      exists: true,
      id: reportId,
      data: reportData,
      photos,
    });
  });

  app.post('/api/cloud/reports/:reportId', async (req, res) => {
    try {
      const { reportId } = req.params;
      if (!isValidEntityId(reportId)) {
        res.status(400).json({ ok: false, error: 'Invalid report ID.' });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ ok: false, error: 'Invalid request payload.' });
        return;
      }

      const result = applyAuthoritativeReportUpsert(reportId, body);
      await awaitBounded([result.sqlPromise], 4000);

      res.json({
        ok: true,
        id: reportId,
        syncVersion: result.syncVersion,
        updatedAt: result.updatedAt,
        data: result.merged,
      });
    } catch (err) {
      console.error('[CloudAPI] POST /api/cloud/reports/:reportId failed:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save report online.',
      });
    }
  });

  app.delete('/api/cloud/reports/:reportId', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }

    const existing = cloudStore.reports[reportId];
    if (
      existing &&
      typeof existing.activeShareLinkId === 'string' &&
      isValidEntityId(existing.activeShareLinkId)
    ) {
      const shareIdToRemove = existing.activeShareLinkId;
      delete cloudStore.shareLinks[shareIdToRemove];
      void sqlDeleteShareLink(shareIdToRemove).catch((err) => {
        console.error('Failed to delete share link from Cloud SQL:', err);
      });
    }

    // Note: cloudStore.vaultPhotos is intentionally preserved when a checklist report is deleted
    // so photos remain archived safely in the separate Photo Vault.
    delete cloudStore.reports[reportId];
    delete cloudStore.photos[reportId];
    void sqlDeleteInspectionReport(reportId).catch((err) => {
      console.error('Failed to delete report from Cloud SQL:', err);
    });
    schedulePersistCloudStore();
    const nowIso = new Date().toISOString();
    broadcastWsAll({
      type: 'library:report_deleted',
      reportId,
      updatedAt: nowIso,
    });
    broadcastCloudEvent({
      type: 'report',
      reportId,
      updatedAt: nowIso,
    });

    res.json({ ok: true });
  });

  app.post('/api/cloud/reports/:reportId/photos', async (req, res) => {
    try {
      const { reportId } = req.params;
      if (!isValidEntityId(reportId)) {
        res.status(400).json({ ok: false, error: 'Invalid report ID.' });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (!body || !Array.isArray(body.photos)) {
        res.status(400).json({ ok: false, error: 'Expected photos array.' });
        return;
      }

      if (!Object.prototype.hasOwnProperty.call(cloudStore.photos, reportId)) {
        cloudStore.photos[reportId] = {};
      }
      const reportPhotos = cloudStore.photos[reportId];
      const nowIso = new Date().toISOString();
      const addedPhotoIds: string[] = [];
      const sqlTasks: Promise<unknown>[] = [];

      for (const rawEntry of body.photos.slice(0, 250)) {
        if (!rawEntry || typeof rawEntry !== 'object') continue;
        const entry = rawEntry as Record<string, unknown>;
        const photoId = entry.id;
        if (!isValidEntityId(photoId)) continue;

        const incoming = sanitizePlainObject(entry.data);
        const existingPhoto = Object.prototype.hasOwnProperty.call(
          reportPhotos,
          photoId
        )
          ? reportPhotos[photoId]
          : null;

        const nextPhotoRecord: Record<string, unknown> = existingPhoto
          ? { ...existingPhoto, ...incoming, updatedAt: nowIso }
          : {
              ...incoming,
              createdAt: incoming.createdAt || nowIso,
              updatedAt: nowIso,
            };
        reportPhotos[photoId] = nextPhotoRecord;

        // Also store a separate independent copy in cloudStore.vaultPhotos so accidental
        // checklist deletions never remove the photo from the Photo Vault.
        const existingVault = Object.prototype.hasOwnProperty.call(
          cloudStore.vaultPhotos,
          photoId
        )
          ? cloudStore.vaultPhotos[photoId]
          : null;
        cloudStore.vaultPhotos[photoId] = existingVault
          ? {
              ...existingVault,
              ...nextPhotoRecord,
              reportId: nextPhotoRecord.reportId || reportId,
              updatedAt: nowIso,
            }
          : {
              ...nextPhotoRecord,
              reportId: nextPhotoRecord.reportId || reportId,
            };

        addedPhotoIds.push(photoId);
        sqlTasks.push(
          runSqlWithRetry(`upsert photo ${photoId}`, () =>
            sqlUpsertInspectionPhoto(reportId, photoId, nextPhotoRecord)
          )
        );
      }

      if (addedPhotoIds.length > 0) {
        if (!Object.prototype.hasOwnProperty.call(cloudStore.reports, reportId)) {
          const meta = sanitizePlainObject(body.reportMeta);
          const firstPhoto = reportPhotos[addedPhotoIds[0]] ?? {};
          cloudStore.reports[reportId] = {
            ownerId:
              (typeof meta.ownerId === 'string' && meta.ownerId) ||
              (typeof firstPhoto.ownerId === 'string' && firstPhoto.ownerId) ||
              'public-inspector',
            ownerName:
              (typeof meta.ownerName === 'string' && meta.ownerName) ||
              (typeof body.editorName === 'string' && body.editorName) ||
              'Inspector',
            documentationNo:
              (typeof meta.documentationNo === 'string' && meta.documentationNo) ||
              'IQAF-005',
            revisionNo:
              (typeof meta.revisionNo === 'string' && meta.revisionNo) || '0',
            dateOfInspection:
              (typeof meta.dateOfInspection === 'string' && meta.dateOfInspection) ||
              (typeof firstPhoto.inspectionDate === 'string' &&
                firstPhoto.inspectionDate) ||
              '',
            storeLocation:
              (typeof meta.storeLocation === 'string' && meta.storeLocation) ||
              (typeof firstPhoto.storeLocation === 'string' &&
                firstPhoto.storeLocation) ||
              '',
            reportSequence:
              typeof meta.reportSequence === 'number' &&
              Number.isInteger(meta.reportSequence)
                ? meta.reportSequence
                : 1,
            inspectedBy:
              (typeof meta.inspectedBy === 'string' && meta.inspectedBy) || '',
            syncVersion: 1,
            photoIds: [],
            stats: { answered: 0, yes: 0, no: 0, na: 0, photoCount: 0 },
            createdAt: nowIso,
            updatedAt: nowIso,
          };
        }

        const rep = cloudStore.reports[reportId];
        const existingIds = Array.isArray(rep.photoIds)
          ? (rep.photoIds as unknown[]).filter(isValidEntityId)
          : [];
        const nextIds = Array.from(
          new Set([...existingIds, ...addedPhotoIds])
        ).slice(0, 250);
        rep.photoIds = nextIds;
        const prevStats =
          rep.stats && typeof rep.stats === 'object'
            ? (rep.stats as Record<string, unknown>)
            : {};
        rep.stats = {
          ...prevStats,
          photoCount: Math.max(nextIds.length, Object.keys(reportPhotos).length),
        };
        rep.updatedAt = nowIso;
        sqlTasks.push(
          runSqlWithRetry(`update report photoIds ${reportId}`, () =>
            sqlUpsertInspectionReport(reportId, rep)
          )
        );
      }

      await awaitBounded(sqlTasks, 4000);
      schedulePersistCloudStore();
      const addedPhotosPayload = addedPhotoIds.map((pid) => ({
        id: pid,
        data: reportPhotos[pid],
      }));
      const reqSessionId =
        typeof body.sessionId === 'string' ? body.sessionId : '';
      const reqEditorName =
        typeof body.editorName === 'string' ? body.editorName : 'Inspector';
      broadcastWsToRoom(
        reportId,
        {
          type: 'photos:updated',
          reportId,
          action: 'upsert',
          sessionId: reqSessionId,
          editorName: reqEditorName,
          updatedAt: nowIso,
          photoIds: Object.keys(reportPhotos),
          addedPhotos: addedPhotosPayload,
        },
        reqSessionId || undefined
      );
      broadcastWsAll({
        type: 'library:photos_updated',
        reportId,
        updatedAt: nowIso,
      });
      broadcastCloudEvent({ type: 'photos', reportId, updatedAt: nowIso });
      res.json({ ok: true, count: addedPhotoIds.length });
    } catch (err) {
      console.error(
        '[CloudAPI] POST /api/cloud/reports/:reportId/photos failed:',
        err
      );
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to upload photo online.',
      });
    }
  });

  app.delete('/api/cloud/reports/:reportId/photos', async (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawIds = Array.isArray(body?.photoIds) ? body.photoIds : [];
    const validIds = rawIds.filter(isValidEntityId);
    const deleteFromVault = body?.deleteFromVault === true;
    const sqlTasks: Promise<unknown>[] = [];

    const reportPhotos = Object.prototype.hasOwnProperty.call(
      cloudStore.photos,
      reportId
    )
      ? cloudStore.photos[reportId]
      : null;

    for (const pid of validIds) {
      if (reportPhotos) {
        delete reportPhotos[pid];
      }
      sqlTasks.push(
        runSqlWithRetry(`delete photo ${pid}`, () =>
          sqlDeleteInspectionPhoto(reportId, pid)
        )
      );
    }

    if (deleteFromVault) {
      for (const pid of validIds) {
        delete cloudStore.vaultPhotos[pid];
        sqlTasks.push(
          runSqlWithRetry(`delete vault photo ${pid}`, () =>
            sqlDeleteInspectionPhotoByPhotoId(pid)
          )
        );
      }
    }

    const nowIso = new Date().toISOString();
    let remainingIds: string[] = [];
    if (Object.prototype.hasOwnProperty.call(cloudStore.reports, reportId)) {
      const rep = cloudStore.reports[reportId];
      const removedSet = new Set(validIds);
      remainingIds = (
        Array.isArray(rep.photoIds) ? (rep.photoIds as unknown[]) : []
      )
        .filter(isValidEntityId)
        .filter((id) => !removedSet.has(id));
      rep.photoIds = remainingIds;
      const prevStats =
        rep.stats && typeof rep.stats === 'object'
          ? (rep.stats as Record<string, unknown>)
          : {};
      rep.stats = {
        ...prevStats,
        photoCount: reportPhotos
          ? Object.keys(reportPhotos).length
          : remainingIds.length,
      };
      rep.updatedAt = nowIso;
      sqlTasks.push(
        runSqlWithRetry(`update report after photo delete ${reportId}`, () =>
          sqlUpsertInspectionReport(reportId, rep)
        )
      );
    }

    await awaitBounded(sqlTasks, 4000);
    schedulePersistCloudStore();
    const reqSessionId =
      typeof body?.sessionId === 'string' ? body.sessionId : '';
    const reqEditorName =
      typeof body?.editorName === 'string' ? body.editorName : 'Inspector';
    broadcastWsToRoom(
      reportId,
      {
        type: 'photos:updated',
        reportId,
        action: 'delete',
        sessionId: reqSessionId,
        editorName: reqEditorName,
        updatedAt: nowIso,
        photoIds: remainingIds,
        deletedPhotoIds: validIds,
      },
      reqSessionId || undefined
    );
    broadcastWsAll({
      type: 'library:photos_updated',
      reportId,
      updatedAt: nowIso,
    });
    broadcastCloudEvent({ type: 'photos', reportId, updatedAt: nowIso });
    res.json({ ok: true });
  });

  app.get('/api/cloud/photos', async (req, res) => {
    const rawIds =
      typeof req.query.reportIds === 'string'
        ? req.query.reportIds.split(',')
        : [];
    const reportIds = rawIds.map((s) => s.trim()).filter(isValidEntityId);
    const byPhotoId = new Map<
      string,
      { id: string; reportId: string; data: Record<string, unknown> }
    >();

    // Hydrate directly from Cloud SQL first so photos survive server restarts / multi-instance reads
    try {
      const sqlPhotos =
        reportIds.length > 0
          ? await sqlGetInspectionPhotosByReportIds(reportIds)
          : await sqlGetAllInspectionPhotos();
      for (const sp of sqlPhotos) {
        if (sp.reportId && sp.reportId !== 'vault') {
          if (!Object.prototype.hasOwnProperty.call(cloudStore.photos, sp.reportId)) {
            cloudStore.photos[sp.reportId] = {};
          }
          if (isNewerRecord(sp.data, cloudStore.photos[sp.reportId][sp.id])) {
            cloudStore.photos[sp.reportId][sp.id] = sp.data;
          }
        }
        if (isNewerRecord(sp.data, cloudStore.vaultPhotos[sp.id])) {
          cloudStore.vaultPhotos[sp.id] = {
            ...sp.data,
            reportId: sp.data.reportId || sp.reportId || 'vault',
          };
        }
        byPhotoId.set(sp.id, {
          id: sp.id,
          reportId: sp.reportId || 'vault',
          data: sp.data,
        });
      }
    } catch (err) {
      console.error('Cloud SQL photos query fallback:', err);
    }

    for (const rid of reportIds) {
      const map = Object.prototype.hasOwnProperty.call(cloudStore.photos, rid)
        ? cloudStore.photos[rid]
        : null;
      if (!map) continue;
      for (const [pid, pdata] of Object.entries(map)) {
        const existing = byPhotoId.get(pid);
        if (!existing || isNewerRecord(pdata, existing.data)) {
          byPhotoId.set(pid, { id: pid, reportId: rid, data: pdata });
        }
      }
    }

    // Also include all separate Photo Vault photos so detached/archived photos stay accessible
    for (const [pid, pdata] of Object.entries(cloudStore.vaultPhotos)) {
      if (byPhotoId.has(pid)) continue;
      const repId =
        typeof pdata.reportId === 'string' && isValidEntityId(pdata.reportId)
          ? pdata.reportId
          : 'vault';
      byPhotoId.set(pid, { id: pid, reportId: repId, data: pdata });
    }

    res.json({ photos: Array.from(byPhotoId.values()) });
  });

  app.get('/api/cloud/vault-photos', async (_req, res) => {
    try {
      const sqlPhotos = await sqlGetAllInspectionPhotos();
      for (const sp of sqlPhotos) {
        if (isNewerRecord(sp.data, cloudStore.vaultPhotos[sp.id])) {
          cloudStore.vaultPhotos[sp.id] = {
            ...sp.data,
            reportId: sp.data.reportId || sp.reportId || 'vault',
          };
        }
      }
    } catch (err) {
      console.error('Cloud SQL vault photos query fallback:', err);
    }

    const results: Array<{
      id: string;
      reportId: string;
      data: Record<string, unknown>;
    }> = [];
    for (const [pid, pdata] of Object.entries(cloudStore.vaultPhotos)) {
      const repId =
        typeof pdata.reportId === 'string' && isValidEntityId(pdata.reportId)
          ? pdata.reportId
          : 'vault';
      results.push({ id: pid, reportId: repId, data: pdata });
    }
    res.json({ photos: results });
  });

  app.post('/api/cloud/vault-photos', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !Array.isArray(body.photos)) {
      res.status(400).json({ error: 'Expected photos array.' });
      return;
    }
    const nowIso = new Date().toISOString();
    let count = 0;
    const sqlTasks: Promise<unknown>[] = [];
    for (const rawEntry of body.photos.slice(0, 250)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      const photoId = entry.id;
      if (!isValidEntityId(photoId)) continue;
      const incoming = sanitizePlainObject(entry.data);
      const existing = Object.prototype.hasOwnProperty.call(
        cloudStore.vaultPhotos,
        photoId
      )
        ? cloudStore.vaultPhotos[photoId]
        : null;
      const nextRecord: Record<string, unknown> = existing
        ? { ...existing, ...incoming, updatedAt: nowIso }
        : { ...incoming, createdAt: incoming.createdAt || nowIso, updatedAt: nowIso };
      cloudStore.vaultPhotos[photoId] = nextRecord;
      const repId =
        typeof nextRecord.reportId === 'string' &&
        isValidEntityId(nextRecord.reportId)
          ? nextRecord.reportId
          : 'vault';
      sqlTasks.push(
        runSqlWithRetry(`upsert vault photo ${photoId}`, () =>
          sqlUpsertInspectionPhoto(repId, photoId, nextRecord)
        )
      );
      count++;
    }
    await awaitBounded(sqlTasks, 4000);
    schedulePersistCloudStore();
    broadcastCloudEvent({ type: 'vault', updatedAt: nowIso });
    res.json({ ok: true, count });
  });

  app.delete('/api/cloud/vault-photos', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawIds = Array.isArray(body?.photoIds) ? body.photoIds : [];
    const validIds = rawIds.filter(isValidEntityId);
    const sqlTasks: Promise<unknown>[] = [];
    for (const pid of validIds) {
      delete cloudStore.vaultPhotos[pid];
      sqlTasks.push(
        runSqlWithRetry(`delete vault photo ${pid}`, () =>
          sqlDeleteInspectionPhotoByPhotoId(pid)
        )
      );
    }
    await awaitBounded(sqlTasks, 4000);
    schedulePersistCloudStore();
    broadcastCloudEvent({
      type: 'vault',
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, deletedCount: validIds.length });
  });

  // ==========================================================================
  // Checklist Version History API
  // ==========================================================================
  app.get('/api/cloud/reports/:reportId/history', async (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    let list = Object.prototype.hasOwnProperty.call(
      cloudStore.history,
      reportId
    )
      ? cloudStore.history[reportId]
      : [];

    if (list.length === 0) {
      try {
        const sqlHist = await sqlGetHistoryEntriesByReportId(reportId);
        if (sqlHist.length > 0) {
          cloudStore.history[reportId] = sqlHist;
          list = sqlHist;
        }
      } catch (err) {
        console.error('Cloud SQL history fetch fallback:', err);
      }
    }
    res.json({ history: list });
  });

  app.post('/api/cloud/reports/:reportId/history', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !body.entry || typeof body.entry !== 'object') {
      res.status(400).json({ error: 'Invalid history entry.' });
      return;
    }
    const sanitizedEntry = sanitizePlainObject(body.entry);
    const entryId =
      typeof sanitizedEntry.id === 'string' && isValidEntityId(sanitizedEntry.id)
        ? sanitizedEntry.id
        : `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    sanitizedEntry.id = entryId;
    sanitizedEntry.reportId = reportId;

    const existingList = Object.prototype.hasOwnProperty.call(
      cloudStore.history,
      reportId
    )
      ? cloudStore.history[reportId]
      : [];
    const filtered = existingList.filter((item) => item.id !== entryId);
    const nextList = [sanitizedEntry, ...filtered].slice(0, 200);
    cloudStore.history[reportId] = nextList;
    void runSqlWithRetry(`upsert history ${entryId}`, () =>
      sqlUpsertHistoryEntry(reportId, entryId, sanitizedEntry)
    );
    schedulePersistCloudStore();
    broadcastCloudEvent({
      type: 'history',
      reportId,
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, id: entryId, count: nextList.length });
  });

  app.get('/api/cloud/share-links/:shareId', async (req, res) => {
    const { shareId } = req.params;
    if (!isValidEntityId(shareId)) {
      res.status(400).json({ error: 'Invalid share ID.' });
      return;
    }
    let data = Object.prototype.hasOwnProperty.call(
      cloudStore.shareLinks,
      shareId
    )
      ? cloudStore.shareLinks[shareId]
      : null;

    if (!data) {
      try {
        const fromSql = await sqlGetShareLinkById(shareId);
        if (fromSql) {
          cloudStore.shareLinks[shareId] = fromSql;
          data = fromSql;
        }
      } catch (err) {
        console.error('Cloud SQL share-link lookup fallback:', err);
      }
    }
    res.json({ exists: Boolean(data), id: shareId, data });
  });

  app.post('/api/cloud/share-links/:shareId', (req, res) => {
    const { shareId } = req.params;
    if (!isValidEntityId(shareId)) {
      res.status(400).json({ error: 'Invalid share ID.' });
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    const incoming = sanitizePlainObject(body?.data);
    const nowIso = new Date().toISOString();
    const existing = Object.prototype.hasOwnProperty.call(
      cloudStore.shareLinks,
      shareId
    )
      ? cloudStore.shareLinks[shareId]
      : null;
    const nextShareDoc: Record<string, unknown> = existing
      ? { ...existing, ...incoming, updatedAt: nowIso }
      : { ...incoming, createdAt: nowIso, updatedAt: nowIso };
    cloudStore.shareLinks[shareId] = nextShareDoc;
    const targetReportId =
      typeof nextShareDoc.reportId === 'string' ? nextShareDoc.reportId : '';
    const shareRole =
      typeof nextShareDoc.role === 'string' ? nextShareDoc.role : 'viewer';
    if (targetReportId) {
      void sqlUpsertShareLink(
        shareId,
        targetReportId,
        shareRole,
        nextShareDoc
      ).catch((err) => {
        console.error('Failed to persist share link to Cloud SQL:', err);
      });
    }
    schedulePersistCloudStore();
    res.json({ ok: true, id: shareId, data: cloudStore.shareLinks[shareId] });
  });

  // ==========================================================================
  // EmailJS Automated Report Summary Delivery Routes
  // ==========================================================================
  app.get('/api/email/status', (req, res) => {
    const token = extractBearerToken(req);
    const verified = token ? verifySessionToken(token) : null;
    if (!verified) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const serviceId = process.env.EMAILJS_SERVICE_ID?.trim() || '';
    const templateId = process.env.EMAILJS_TEMPLATE_ID?.trim() || '';
    const publicKey = process.env.EMAILJS_PUBLIC_KEY?.trim() || '';
    res.json({
      ok: true,
      configured: Boolean(serviceId && templateId && publicKey),
    });
  });

  app.post('/api/email/send', async (req, res) => {
    const token = extractBearerToken(req);
    const verified = token ? verifySessionToken(token) : null;
    if (!verified) {
      res.status(401).json({
        ok: false,
        error: 'Session authentication is required to send automated emails.',
      });
      return;
    }

    const serviceId = process.env.EMAILJS_SERVICE_ID?.trim() || '';
    const templateId = process.env.EMAILJS_TEMPLATE_ID?.trim() || '';
    const publicKey = process.env.EMAILJS_PUBLIC_KEY?.trim() || '';
    const privateKey = process.env.EMAILJS_PRIVATE_KEY?.trim() || '';

    if (!serviceId || !templateId || !publicKey) {
      res.status(503).json({
        ok: false,
        error:
          'EmailJS is not configured on the server yet. Set EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, and EMAILJS_PUBLIC_KEY in Secrets (.env), or use Gmail delivery.',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (
      !body ||
      typeof body !== 'object' ||
      !body.templateParams ||
      typeof body.templateParams !== 'object'
    ) {
      res.status(400).json({ ok: false, error: 'Invalid email request payload.' });
      return;
    }

    const rawParams = body.templateParams as Record<string, unknown>;
    const toEmail = sanitizeText(rawParams.to_email, 600);
    if (!toEmail) {
      res.status(400).json({ ok: false, error: 'Recipient email address is required.' });
      return;
    }

    const sanitizedTemplateParams: Record<string, string | number> = {
      to_email: toEmail,
      cc_email: sanitizeText(rawParams.cc_email, 600),
      subject: sanitizeText(rawParams.subject, 240),
      report_no: sanitizeText(rawParams.report_no, 120),
      store_location: sanitizeText(rawParams.store_location, 200),
      inspection_date: sanitizeText(rawParams.inspection_date, 80),
      inspection_time: sanitizeText(rawParams.inspection_time, 80),
      inspected_by: sanitizeText(rawParams.inspected_by, 160),
      compliance_score: sanitizeText(rawParams.compliance_score, 80),
      compliance_score_pct: sanitizeText(rawParams.compliance_score_pct, 40),
      compliance_score_10pt: sanitizeText(rawParams.compliance_score_10pt, 40),
      items_checked: sanitizeText(rawParams.items_checked, 60),
      yes_count: Number(rawParams.yes_count) || 0,
      no_count: Number(rawParams.no_count) || 0,
      na_count: Number(rawParams.na_count) || 0,
      photo_count: Number(rawParams.photo_count) || 0,
      deviations_count: Number(rawParams.deviations_count) || 0,
      sender_note: sanitizeText(rawParams.sender_note, 1500),
      deviations_text: sanitizeText(rawParams.deviations_text, 25000),
      summary_text: sanitizeText(rawParams.summary_text, 30000),
      message: sanitizeText(rawParams.message, 30000),
      message_html: sanitizeText(rawParams.message_html, 60000),
    };

    try {
      const emailJsPayload: Record<string, unknown> = {
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey,
        template_params: sanitizedTemplateParams,
      };
      if (privateKey) {
        emailJsPayload.accessToken = privateKey;
      }

      const upstream = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(emailJsPayload),
      });

      const responseText = await upstream.text();
      if (!upstream.ok) {
        res.status(502).json({
          ok: false,
          error: `EmailJS delivery failed (HTTP ${upstream.status}): ${responseText.slice(0, 240) || 'Upstream error'}`,
        });
        return;
      }

      res.json({
        ok: true,
        provider: 'emailjs',
        messageId: `emailjs-${Date.now()}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error contacting EmailJS';
      res.status(502).json({
        ok: false,
        error: `Could not reach EmailJS service: ${msg}`,
      });
    }
  });

  // Ensure unmatched /api/* routes and body-parser / Express errors always return clean JSON
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const errObj = err as { status?: number; statusCode?: number; type?: string; message?: string } | null;
      const status =
        errObj?.type === 'entity.too.large'
          ? 413
          : typeof errObj?.status === 'number'
            ? errObj.status
            : typeof errObj?.statusCode === 'number'
              ? errObj.statusCode
              : 500;
      const message =
        errObj?.type === 'entity.too.large'
          ? 'Uploaded payload exceeded the server request size limit.'
          : errObj?.message || 'Unexpected server error.';
      console.error(`[ServerError] ${req.method} ${req.originalUrl} -> HTTP ${status}:`, message);
      if (req.originalUrl.startsWith('/api/')) {
        res.status(status).json({ ok: false, error: message });
        return;
      }
      res.status(status).send(message);
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  void hydrateCloudStoreFromSql();

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (WebSocket /ws/realtime enabled)`);
  });
}

void startServer();
