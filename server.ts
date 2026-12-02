import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface DeviationInput {
  itemNumber: number;
  sectionCode: string;
  sectionTitle: string;
  itemText: string;
  recordedDeviation: string;
  recordedCorrectiveAction: string;
}

interface DeviationSuggestionOutput {
  itemNumber: number;
  rootCauseHint: string;
  recommendedAction: string;
  preventiveMeasure: string;
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

const TOTAL_CHECKLIST_ITEMS = 50;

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

function validateDeviations(raw: unknown): DeviationInput[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > TOTAL_CHECKLIST_ITEMS) return null;

  const validated: DeviationInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const obj = entry as Record<string, unknown>;
    const itemNumber = Number(obj.itemNumber);
    if (!Number.isInteger(itemNumber) || itemNumber < 1 || itemNumber > TOTAL_CHECKLIST_ITEMS) {
      return null;
    }
    const itemText = sanitizeText(obj.itemText, 500);
    if (!itemText) return null;

    validated.push({
      itemNumber,
      sectionCode: sanitizeText(obj.sectionCode, 10),
      sectionTitle: sanitizeText(obj.sectionTitle, 160),
      itemText,
      recordedDeviation: sanitizeText(obj.recordedDeviation, 1000),
      recordedCorrectiveAction: sanitizeText(obj.recordedCorrectiveAction, 1000),
    });
  }
  return validated;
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

const DATA_DIR = path.resolve(__dirname, '.data');
const CLOUD_DB_FILE = path.join(DATA_DIR, 'cloud-db.json');

function loadCloudStore(): ServerCloudStore {
  try {
    if (fs.existsSync(CLOUD_DB_FILE)) {
      const raw = fs.readFileSync(CLOUD_DB_FILE, 'utf8');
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
    const tmpFile = `${CLOUD_DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(cloudStore), 'utf8');
    fs.renameSync(tmpFile, CLOUD_DB_FILE);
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

  return {
    merged,
    updatedAt: nowIso,
    syncVersion: nextSyncVersion,
    changedItemNumbers,
    changedMeta,
    changedSignOffKeys,
    sessionId: resolvedSessionId,
    editorName,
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

  app.use(express.json({ limit: '25mb' }));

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

  app.get('/api/cloud/reports', (_req, res) => {
    const list = Object.entries(cloudStore.reports).map(([id, data]) => ({
      id,
      data,
    }));
    res.json({ reports: list });
  });

  app.get('/api/cloud/reports/:reportId', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    const reportData = Object.prototype.hasOwnProperty.call(
      cloudStore.reports,
      reportId
    )
      ? cloudStore.reports[reportId]
      : null;

    if (!reportData) {
      res.json({ exists: false, id: reportId, data: null, photos: [] });
      return;
    }

    const reportPhotosMap = Object.prototype.hasOwnProperty.call(
      cloudStore.photos,
      reportId
    )
      ? cloudStore.photos[reportId]
      : {};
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

  app.post('/api/cloud/reports/:reportId', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }

    const result = applyAuthoritativeReportUpsert(reportId, body);

    res.json({
      ok: true,
      id: reportId,
      syncVersion: result.syncVersion,
      updatedAt: result.updatedAt,
      data: result.merged,
    });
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
      delete cloudStore.shareLinks[existing.activeShareLinkId];
    }

    // Note: cloudStore.vaultPhotos is intentionally preserved when a checklist report is deleted
    // so photos remain archived safely in the separate Photo Vault.
    delete cloudStore.reports[reportId];
    delete cloudStore.photos[reportId];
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

  app.post('/api/cloud/reports/:reportId/photos', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !Array.isArray(body.photos)) {
      res.status(400).json({ error: 'Expected photos array.' });
      return;
    }

    if (!Object.prototype.hasOwnProperty.call(cloudStore.photos, reportId)) {
      cloudStore.photos[reportId] = {};
    }
    const reportPhotos = cloudStore.photos[reportId];
    const nowIso = new Date().toISOString();
    const addedPhotoIds: string[] = [];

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
    }

    if (
      addedPhotoIds.length > 0 &&
      Object.prototype.hasOwnProperty.call(cloudStore.reports, reportId)
    ) {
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
        photoCount: Object.keys(reportPhotos).length,
      };
      rep.updatedAt = nowIso;
    }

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
  });

  app.delete('/api/cloud/reports/:reportId/photos', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawIds = Array.isArray(body?.photoIds) ? body.photoIds : [];
    const validIds = rawIds.filter(isValidEntityId);
    const deleteFromVault = body?.deleteFromVault === true;

    const reportPhotos = Object.prototype.hasOwnProperty.call(
      cloudStore.photos,
      reportId
    )
      ? cloudStore.photos[reportId]
      : null;

    if (reportPhotos) {
      for (const pid of validIds) {
        delete reportPhotos[pid];
      }
    }

    if (deleteFromVault) {
      for (const pid of validIds) {
        delete cloudStore.vaultPhotos[pid];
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
    }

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

  app.get('/api/cloud/photos', (req, res) => {
    const rawIds =
      typeof req.query.reportIds === 'string'
        ? req.query.reportIds.split(',')
        : [];
    const reportIds = rawIds.map((s) => s.trim()).filter(isValidEntityId);
    const results: Array<{
      id: string;
      reportId: string;
      data: Record<string, unknown>;
    }> = [];
    const seenPhotoIds = new Set<string>();

    for (const rid of reportIds) {
      const map = Object.prototype.hasOwnProperty.call(cloudStore.photos, rid)
        ? cloudStore.photos[rid]
        : null;
      if (!map) continue;
      for (const [pid, pdata] of Object.entries(map)) {
        seenPhotoIds.add(pid);
        results.push({ id: pid, reportId: rid, data: pdata });
      }
    }

    // Also include all separate Photo Vault photos so detached/archived photos stay accessible
    for (const [pid, pdata] of Object.entries(cloudStore.vaultPhotos)) {
      if (seenPhotoIds.has(pid)) continue;
      const repId =
        typeof pdata.reportId === 'string' && isValidEntityId(pdata.reportId)
          ? pdata.reportId
          : 'vault';
      results.push({ id: pid, reportId: repId, data: pdata });
    }

    res.json({ photos: results });
  });

  app.get('/api/cloud/vault-photos', (_req, res) => {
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

  app.post('/api/cloud/vault-photos', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !Array.isArray(body.photos)) {
      res.status(400).json({ error: 'Expected photos array.' });
      return;
    }
    const nowIso = new Date().toISOString();
    let count = 0;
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
      cloudStore.vaultPhotos[photoId] = existing
        ? { ...existing, ...incoming, updatedAt: nowIso }
        : { ...incoming, createdAt: incoming.createdAt || nowIso, updatedAt: nowIso };
      count++;
    }
    schedulePersistCloudStore();
    broadcastCloudEvent({ type: 'vault', updatedAt: nowIso });
    res.json({ ok: true, count });
  });

  app.delete('/api/cloud/vault-photos', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawIds = Array.isArray(body?.photoIds) ? body.photoIds : [];
    const validIds = rawIds.filter(isValidEntityId);
    for (const pid of validIds) {
      delete cloudStore.vaultPhotos[pid];
    }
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
  app.get('/api/cloud/reports/:reportId/history', (req, res) => {
    const { reportId } = req.params;
    if (!isValidEntityId(reportId)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    const list = Object.prototype.hasOwnProperty.call(
      cloudStore.history,
      reportId
    )
      ? cloudStore.history[reportId]
      : [];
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
    const nextList = [sanitizedEntry, ...filtered].slice(0, 40);
    cloudStore.history[reportId] = nextList;
    schedulePersistCloudStore();
    broadcastCloudEvent({
      type: 'history',
      reportId,
      updatedAt: new Date().toISOString(),
    });
    res.json({ ok: true, id: entryId, count: nextList.length });
  });

  app.get('/api/cloud/share-links/:shareId', (req, res) => {
    const { shareId } = req.params;
    if (!isValidEntityId(shareId)) {
      res.status(400).json({ error: 'Invalid share ID.' });
      return;
    }
    const data = Object.prototype.hasOwnProperty.call(
      cloudStore.shareLinks,
      shareId
    )
      ? cloudStore.shareLinks[shareId]
      : null;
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
    cloudStore.shareLinks[shareId] = existing
      ? { ...existing, ...incoming, updatedAt: nowIso }
      : { ...incoming, createdAt: nowIso, updatedAt: nowIso };
    schedulePersistCloudStore();
    res.json({ ok: true, id: shareId, data: cloudStore.shareLinks[shareId] });
  });

  app.post('/api/ai/deviation-suggestions', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured on the server. Add it in Secrets to generate AI deviation suggestions.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request payload.' });
        return;
      }

      const deviations = validateDeviations(body.deviations);
      if (deviations === null) {
        res.status(400).json({
          error:
            `Invalid deviations list. Expected an array of up to ${TOTAL_CHECKLIST_ITEMS} valid checklist items.`,
        });
        return;
      }

      const storeLocation =
        sanitizeText(body.storeLocation, 200) || 'Store Branch';
      const dateOfInspection = sanitizeText(body.dateOfInspection, 40) || 'N/A';
      const reportNo = sanitizeText(body.reportNo, 120) || 'IQAF-005';
      const complianceRateRaw = body.complianceRate;
      const complianceRate =
        typeof complianceRateRaw === 'number' &&
        Number.isFinite(complianceRateRaw) &&
        complianceRateRaw >= 0 &&
        complianceRateRaw <= 100
          ? Math.round(complianceRateRaw)
          : null;
      const totalChecked =
        typeof body.totalChecked === 'number' && Number.isFinite(body.totalChecked)
          ? Math.max(0, Math.min(TOTAL_CHECKLIST_ITEMS, Math.round(body.totalChecked)))
          : 0;
      const yesCount =
        typeof body.yesCount === 'number' && Number.isFinite(body.yesCount)
          ? Math.max(0, Math.min(TOTAL_CHECKLIST_ITEMS, Math.round(body.yesCount)))
          : 0;

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      if (deviations.length === 0) {
        const summaryPrompt = `You are a Food Safety & Restaurant Quality Assurance Specialist writing a brief executive summary for a store inspection email report based on IQAF-005.
Store: ${storeLocation}
Report No.: ${reportNo}
Inspection Date: ${dateOfInspection}
Items Checked: ${totalChecked} / ${TOTAL_CHECKLIST_ITEMS}
Complied (Yes): ${yesCount}
Compliance Score: ${complianceRate !== null ? `${complianceRate}%` : 'N/A'}
Deviations (No): 0

Write a concise, professional 2-sentence QA email note acknowledging zero recorded deviations and encouraging continued adherence to food safety and sanitation standards.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: summaryPrompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallEmailNote: {
                  type: Type.STRING,
                  description:
                    'Concise 2-sentence professional QA summary for the email report.',
                },
              },
              required: ['overallEmailNote'],
            },
          },
        });

        const parsed = JSON.parse(response.text || '{}') as {
          overallEmailNote?: string;
        };

        res.json({
          overallEmailNote:
            sanitizeText(parsed.overallEmailNote, 800) ||
            'All applicable inspected items complied with IQAF-005 standards with zero deviations logged.',
          suggestions: [],
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const deviationsBlock = deviations
        .map(
          (d) =>
            `- Item #${d.itemNumber} [Section ${d.sectionCode}: ${d.sectionTitle}]
  Checklist Requirement: ${d.itemText}
  Recorded Findings: ${d.recordedDeviation || '(Not yet detailed by inspector)'}
  Recorded Corrective Action: ${d.recordedCorrectiveAction || '(None recorded yet)'}`
        )
        .join('\n\n');

      const prompt = `You are a Senior Food Safety & Restaurant Quality Assurance Auditor reviewing an IQAF-005 Store Inspection Report before it is emailed to store management and the Area Manager.

Inspection Context:
- Store Location: ${storeLocation}
- Report No.: ${reportNo}
- Inspection Date: ${dateOfInspection}
- Items Checked: ${totalChecked} / ${TOTAL_CHECKLIST_ITEMS}
- Compliance Score: ${complianceRate !== null ? `${complianceRate}%` : 'N/A'}
- Total Deviations (No): ${deviations.length}

Deviations Requiring Email-Only Recommendations:
${deviationsBlock}

Instructions:
1. Provide an "overallEmailNote": 2 to 3 crisp, actionable sentences summarizing overall compliance posture and top immediate priorities for the branch team and Area Manager.
2. Provide a "suggestions" array with EXACTLY ONE entry per listed deviation itemNumber (preserve each itemNumber exactly).
3. For each deviation, provide practical, specific restaurant food-safety/QA guidance:
   - "rootCauseHint": 1 concise sentence identifying the likely operational gap or food-safety risk.
   - "recommendedAction": 1 to 2 concrete immediate corrective steps the shift/store manager should execute (complementing any recorded corrective action without repeating it verbatim).
   - "preventiveMeasure": 1 practical recurring control, log, or coaching habit to prevent recurrence.
4. Keep every field concise, professional, and directly usable in an email report. No markdown bullets or asterisks.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallEmailNote: {
                type: Type.STRING,
                description:
                  '2-3 sentence executive QA summary for the email report.',
              },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    itemNumber: {
                      type: Type.INTEGER,
                      description: 'Exact checklist item number.',
                    },
                    rootCauseHint: {
                      type: Type.STRING,
                      description: 'Concise food-safety risk or root cause.',
                    },
                    recommendedAction: {
                      type: Type.STRING,
                      description: 'Specific immediate corrective recommendation.',
                    },
                    preventiveMeasure: {
                      type: Type.STRING,
                      description: 'Ongoing preventive control to avoid recurrence.',
                    },
                  },
                  required: [
                    'itemNumber',
                    'rootCauseHint',
                    'recommendedAction',
                    'preventiveMeasure',
                  ],
                },
              },
            },
            required: ['overallEmailNote', 'suggestions'],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({
          error: 'AI model returned an empty response. Please try again.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        overallEmailNote?: string;
        suggestions?: unknown[];
      };

      const validItemNumbers = new Set(deviations.map((d) => d.itemNumber));
      const suggestionMap = new Map<number, DeviationSuggestionOutput>();

      if (Array.isArray(parsed.suggestions)) {
        for (const entry of parsed.suggestions) {
          if (!entry || typeof entry !== 'object') continue;
          const obj = entry as Record<string, unknown>;
          const num = Number(obj.itemNumber);
          if (!validItemNumbers.has(num)) continue;
          suggestionMap.set(num, {
            itemNumber: num,
            rootCauseHint: sanitizeText(obj.rootCauseHint, 500),
            recommendedAction: sanitizeText(obj.recommendedAction, 700),
            preventiveMeasure: sanitizeText(obj.preventiveMeasure, 500),
          });
        }
      }

      const orderedSuggestions: DeviationSuggestionOutput[] = [];
      for (const dev of deviations) {
        const match = suggestionMap.get(dev.itemNumber);
        if (match) {
          orderedSuggestions.push(match);
        }
      }

      res.json({
        overallEmailNote: sanitizeText(parsed.overallEmailNote, 1000),
        suggestions: orderedSuggestions,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to generate AI deviation suggestions.';
      res.status(502).json({
        error: `AI suggestion generation failed: ${message}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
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

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (WebSocket /ws/realtime enabled)`);
  });
}

void startServer();
