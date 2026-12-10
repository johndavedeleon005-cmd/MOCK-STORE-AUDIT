import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  setDoc,
} from 'firebase/firestore';
import { db, isFirestoreEnabled } from '../firebase';
import type { SignOffRoleKey } from '../types/inspection';

export type RealtimeConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'disconnected';

export interface LiveInspectorPresence {
  sessionId: string;
  inspectorName: string;
  email: string;
  color: string;
  reportId: string;
  activeItemNumber: number | null;
  activeSectionCode: string | null;
  lastSeenAt: string;
}

export interface ReportDeltaEvent {
  reportId: string;
  sessionId: string;
  editorName: string;
  editorColor: string;
  syncVersion: number;
  updatedAt: string;
  changedItemNumbers: number[];
  changedMeta: boolean;
  changedSignOffKeys: SignOffRoleKey[];
  data: Record<string, unknown>;
}

export interface ReportStateEvent {
  reportId: string;
  exists: boolean;
  data: Record<string, unknown> | null;
  photos: Array<{ id: string; data: Record<string, unknown> }>;
}

export interface PhotosUpdatedEvent {
  reportId: string;
  action: 'upsert' | 'delete';
  sessionId: string;
  editorName: string;
  updatedAt: string;
  photoIds: string[];
  addedPhotos?: Array<{ id: string; data: Record<string, unknown> }>;
  deletedPhotoIds?: string[];
}

export interface LibrarySyncEvent {
  type: 'report_updated' | 'report_deleted' | 'photos_updated' | 'vault_updated';
  reportId?: string;
  updatedAt: string;
  data?: Record<string, unknown>;
}

export interface PatchReportPayload {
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

export interface PatchReportAck {
  ok: boolean;
  id: string;
  syncVersion: number;
  updatedAt: string;
  data: Record<string, unknown>;
}

type PendingAck = {
  resolve: (ack: PatchReportAck | null) => void;
  timer: number;
};

const PRESENCE_PALETTE = [
  '#059669',
  '#2563eb',
  '#7c3aed',
  '#d97706',
  '#db2777',
  '#0891b2',
  '#4f46e5',
];

function pickInspectorColor(sessionId: string): string {
  let hash = 0;
  for (let i = 0; i < sessionId.length; i++) {
    hash = (hash * 31 + sessionId.charCodeAt(i)) | 0;
  }
  return PRESENCE_PALETTE[Math.abs(hash) % PRESENCE_PALETTE.length];
}

export function isStaticHostEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  return (
    host === 'github.io' ||
    host.endsWith('.github.io') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.netlify.app')
  );
}

const PRESENCE_STALE_MS = 120_000;

class RealtimeSyncClient {
  private ws: WebSocket | null = null;
  private status: RealtimeConnectionStatus = 'disconnected';
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private started = false;
  private reqCounter = 0;
  private firestoreMode = isStaticHostEnvironment();
  private firestoreReadQuotaExhausted = false;
  private firestoreWriteQuotaExhausted = false;
  private firestorePresenceUnsub: (() => void) | null = null;
  private firestoreHeartbeatTimer: number | null = null;
  private firestoreFocusDebounceTimer: number | null = null;
  private activeFirestoreRoomId: string | null = null;
  private broadcastChannel: BroadcastChannel | null = null;

  private currentRoom: {
    reportId: string;
    sessionId: string;
    inspectorName: string;
    email: string;
    activeItemNumber: number | null;
    activeSectionCode: string | null;
  } | null = null;

  private currentPresence: LiveInspectorPresence[] = [];
  private pendingAcks = new Map<string, PendingAck>();

  private statusListeners = new Set<(s: RealtimeConnectionStatus) => void>();
  private presenceListeners = new Set<(list: LiveInspectorPresence[]) => void>();
  private deltaListeners = new Set<(ev: ReportDeltaEvent) => void>();
  private stateListeners = new Set<(ev: ReportStateEvent) => void>();
  private photosListeners = new Set<(ev: PhotosUpdatedEvent) => void>();
  private libraryListeners = new Set<(ev: LibrarySyncEvent) => void>();
  private reconnectListeners = new Set<() => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.broadcastChannel = new BroadcastChannel(
            'iqaf005_public_cloud_channel'
          );
          this.broadcastChannel.onmessage = (event) => {
            const msg = event.data as Record<string, unknown> | null;
            if (!msg || typeof msg !== 'object') return;
            this.handleMessage(msg);
          };
        } catch {
          this.broadcastChannel = null;
        }
      }

      window.addEventListener('online', () => {
        if (this.firestoreMode) {
          const wasOffline = this.status !== 'connected';
          this.setStatus('connected');
          this.syncFirestorePresenceNow();
          if (wasOffline) {
            this.notifyReconnectListeners();
          }
          return;
        }
        if (this.started && this.status !== 'connected') {
          this.reconnectAttempts = 0;
          this.connect();
        }
      });

      window.addEventListener('offline', () => {
        if (this.firestoreMode) {
          this.setStatus('disconnected');
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (this.firestoreMode) {
            if (typeof navigator === 'undefined' || navigator.onLine) {
              this.setStatus('connected');
              this.syncFirestorePresenceNow();
            }
            return;
          }
          if (
            this.started &&
            (!this.ws || this.ws.readyState !== WebSocket.OPEN)
          ) {
            this.reconnectAttempts = 0;
            this.connect();
          }
        }
      });

      const cleanupPresence = () => {
        if (
          this.currentRoom &&
          this.firestoreMode &&
          isFirestoreEnabled &&
          !this.firestoreWriteQuotaExhausted
        ) {
          const { reportId, sessionId } = this.currentRoom;
          if (reportId && sessionId) {
            void deleteDoc(
              doc(db, 'reports', reportId, 'presence', sessionId)
            ).catch(() => undefined);
          }
        }
      };
      window.addEventListener('pagehide', cleanupPresence);
      window.addEventListener('beforeunload', cleanupPresence);
    }
  }

  public broadcastCrossTabMessage(payload: Record<string, unknown>): void {
    if (!this.broadcastChannel) return;
    try {
      this.broadcastChannel.postMessage(payload);
    } catch {
      // ignore
    }
  }

  public setFirestoreQuotaState(opts: {
    readExhausted?: boolean;
    writeExhausted?: boolean;
  }): void {
    if (typeof opts.readExhausted === 'boolean') {
      this.firestoreReadQuotaExhausted = opts.readExhausted;
      if (opts.readExhausted && this.firestorePresenceUnsub) {
        try {
          this.firestorePresenceUnsub();
        } catch {
          // ignore
        }
        this.firestorePresenceUnsub = null;
      }
    }
    if (typeof opts.writeExhausted === 'boolean') {
      this.firestoreWriteQuotaExhausted = opts.writeExhausted;
      if (opts.writeExhausted && this.firestoreHeartbeatTimer !== null) {
        window.clearInterval(this.firestoreHeartbeatTimer);
        this.firestoreHeartbeatTimer = null;
      }
    }
  }

  private notifyReconnectListeners(): void {
    for (const cb of Array.from(this.reconnectListeners)) {
      try {
        cb();
      } catch {
        // ignore
      }
    }
  }

  private notifyPresenceListeners(list: LiveInspectorPresence[]): void {
    this.currentPresence = list;
    for (const cb of Array.from(this.presenceListeners)) {
      try {
        cb(list);
      } catch {
        // ignore
      }
    }
  }

  public start(): void {
    if (typeof window === 'undefined') {
      return;
    }
    if (this.firestoreMode) {
      this.started = true;
      this.setStatus(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'disconnected'
          : 'connected'
      );
      this.ensureFirestoreRoomPresence();
      return;
    }
    if (typeof WebSocket === 'undefined') {
      return;
    }
    if (this.started) {
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
        this.connect();
      }
      return;
    }
    this.started = true;
    this.connect();
  }

  /**
   * Switches from Express WebSocket transport to serverless Firebase Firestore
   * real-time transport (used automatically on GitHub Pages and static hosts).
   */
  public enableFirestoreMode(): void {
    if (this.firestoreMode && this.status === 'connected') {
      return;
    }
    this.firestoreMode = true;
    this.started = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    for (const [reqId, pending] of Array.from(this.pendingAcks.entries())) {
      window.clearTimeout(pending.timer);
      pending.resolve(null);
      this.pendingAcks.delete(reqId);
    }
    this.setStatus(
      typeof navigator !== 'undefined' && !navigator.onLine
        ? 'disconnected'
        : 'connected'
    );
    this.ensureFirestoreRoomPresence();
  }

  public disable(): void {
    this.enableFirestoreMode();
  }

  public isFirestoreRealtimeMode(): boolean {
    return this.firestoreMode;
  }

  public getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  public isConnected(): boolean {
    if (this.firestoreMode) {
      return false; // Return false for WS packet sends so cloudReports writes directly to Firestore
    }
    return (
      this.status === 'connected' &&
      this.ws !== null &&
      this.ws.readyState === WebSocket.OPEN
    );
  }

  public getPresence(): LiveInspectorPresence[] {
    return this.currentPresence;
  }

  private setStatus(next: RealtimeConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const cb of Array.from(this.statusListeners)) {
      try {
        cb(next);
      } catch {
        // ignore listener errors
      }
    }
  }

  private buildLocalPresenceEntry(): LiveInspectorPresence | null {
    if (!this.currentRoom) return null;
    return {
      sessionId: this.currentRoom.sessionId,
      inspectorName: this.currentRoom.inspectorName || 'Inspector',
      email: this.currentRoom.email || '',
      color: pickInspectorColor(this.currentRoom.sessionId),
      reportId: this.currentRoom.reportId,
      activeItemNumber: this.currentRoom.activeItemNumber,
      activeSectionCode: this.currentRoom.activeSectionCode,
      lastSeenAt: new Date().toISOString(),
    };
  }

  private syncFirestorePresenceNow(): void {
    if (!this.currentRoom) return;
    const localSelf = this.buildLocalPresenceEntry();
    if (localSelf) {
      this.broadcastCrossTabMessage({
        type: 'presence:update',
        reportId: this.currentRoom.reportId,
        inspectors: [localSelf],
      });
    }
    if (
      !this.firestoreMode ||
      !isFirestoreEnabled ||
      this.firestoreWriteQuotaExhausted ||
      this.firestoreReadQuotaExhausted
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const room = this.currentRoom;
    const presenceRef = doc(
      db,
      'reports',
      room.reportId,
      'presence',
      room.sessionId
    );
    const nowIso = new Date().toISOString();
    const payload: Record<string, unknown> = {
      sessionId: room.sessionId,
      inspectorName: (room.inspectorName || 'Inspector').slice(0, 160),
      email: (room.email || '').slice(0, 200),
      color: pickInspectorColor(room.sessionId),
      reportId: room.reportId,
      activeItemNumber:
        typeof room.activeItemNumber === 'number' ? room.activeItemNumber : 0,
      activeSectionCode: (room.activeSectionCode || '').slice(0, 8),
      lastSeenAt: nowIso,
      lastSeenMs: Date.now(),
    };
    void setDoc(presenceRef, payload, { merge: true }).catch((err) => {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('quota') || msg.includes('resource-exhausted')) {
        this.setFirestoreQuotaState({ writeExhausted: true });
      }
    });
  }

  private ensureFirestoreRoomPresence(): void {
    if (!this.currentRoom) return;
    const localSelf = this.buildLocalPresenceEntry();
    if (localSelf && this.currentPresence.length === 0) {
      this.notifyPresenceListeners([localSelf]);
    }
    if (
      !this.firestoreMode ||
      !isFirestoreEnabled ||
      this.firestoreReadQuotaExhausted
    ) {
      return;
    }

    const targetReportId = this.currentRoom.reportId;
    this.syncFirestorePresenceNow();

    if (
      this.firestoreHeartbeatTimer === null &&
      !this.firestoreWriteQuotaExhausted
    ) {
      this.firestoreHeartbeatTimer = window.setInterval(() => {
        this.syncFirestorePresenceNow();
      }, 60_000);
    }

    if (
      this.activeFirestoreRoomId === targetReportId &&
      this.firestorePresenceUnsub
    ) {
      return;
    }

    if (this.firestorePresenceUnsub) {
      this.firestorePresenceUnsub();
      this.firestorePresenceUnsub = null;
    }
    this.activeFirestoreRoomId = targetReportId;

    try {
      const colRef = query(
        collection(db, 'reports', targetReportId, 'presence'),
        limit(25)
      );
      this.firestorePresenceUnsub = onSnapshot(
        colRef,
        (snap) => {
          if (!this.currentRoom || this.currentRoom.reportId !== targetReportId) {
            return;
          }
          const nowMs = Date.now();
          const bySession = new Map<string, LiveInspectorPresence>();
          const selfEntry = this.buildLocalPresenceEntry();
          if (selfEntry) {
            bySession.set(selfEntry.sessionId, selfEntry);
          }

          for (const d of snap.docs) {
            const raw = d.data() as Record<string, unknown>;
            const sid = String(raw.sessionId || d.id);
            const seenMs =
              typeof raw.lastSeenMs === 'number'
                ? raw.lastSeenMs
                : Date.parse(String(raw.lastSeenAt || '')) || 0;
            if (sid !== this.currentRoom.sessionId && nowMs - seenMs > PRESENCE_STALE_MS) {
              continue;
            }
            const itemNum = Number(raw.activeItemNumber || 0);
            bySession.set(sid, {
              sessionId: sid,
              inspectorName: String(raw.inspectorName || 'Inspector'),
              email: String(raw.email || ''),
              color: String(raw.color || pickInspectorColor(sid)),
              reportId: targetReportId,
              activeItemNumber: itemNum > 0 ? itemNum : null,
              activeSectionCode: raw.activeSectionCode
                ? String(raw.activeSectionCode)
                : null,
              lastSeenAt: String(raw.lastSeenAt || new Date().toISOString()),
            });
          }

          this.notifyPresenceListeners(Array.from(bySession.values()));
        },
        (err) => {
          const msg = String(err?.message || err || '').toLowerCase();
          if (msg.includes('quota') || msg.includes('resource-exhausted')) {
            this.setFirestoreQuotaState({ readExhausted: true });
          }
          const selfEntry = this.buildLocalPresenceEntry();
          if (selfEntry) {
            this.notifyPresenceListeners([selfEntry]);
          }
        }
      );
    } catch {
      const selfEntry = this.buildLocalPresenceEntry();
      if (selfEntry) {
        this.notifyPresenceListeners([selfEntry]);
      }
    }
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/realtime`;
  }

  private connect(): void {
    if (this.firestoreMode) {
      this.setStatus(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'disconnected'
          : 'connected'
      );
      this.ensureFirestoreRoomPresence();
      return;
    }
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const wasReconnect = this.reconnectAttempts > 0;
    this.setStatus(wasReconnect ? 'reconnecting' : 'connecting');

    try {
      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const didReconnect = this.reconnectAttempts > 0;
        this.reconnectAttempts = 0;
        this.setStatus('connected');

        if (this.currentRoom) {
          this.sendRaw({
            type: 'presence:join',
            ...this.currentRoom,
          });
        }

        if (this.pingTimer !== null) {
          window.clearInterval(this.pingTimer);
        }
        this.pingTimer = window.setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.sendRaw({ type: 'ping', ts: Date.now() });
          }
        }, 20_000);

        if (didReconnect) {
          this.notifyReconnectListeners();
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          this.handleMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        // onclose will handle reconnect
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.pingTimer !== null) {
          window.clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        for (const [reqId, pending] of Array.from(this.pendingAcks.entries())) {
          window.clearTimeout(pending.timer);
          pending.resolve(null);
          this.pendingAcks.delete(reqId);
        }

        if (this.firestoreMode) {
          this.setStatus(
            typeof navigator !== 'undefined' && !navigator.onLine
              ? 'disconnected'
              : 'connected'
          );
          this.ensureFirestoreRoomPresence();
          return;
        }

        if (!this.started) {
          this.setStatus('disconnected');
          return;
        }

        this.setStatus(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'disconnected'
            : 'reconnecting'
        );
        const delay = Math.min(4000, 500 * Math.pow(2, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, delay);
      };
    } catch {
      this.setStatus('disconnected');
    }
  }

  private sendRaw(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public emitPhotosUpdated(ev: PhotosUpdatedEvent): void {
    for (const cb of Array.from(this.photosListeners)) {
      try {
        cb(ev);
      } catch {
        // ignore
      }
    }
  }

  public emitReportDelta(ev: ReportDeltaEvent): void {
    for (const cb of Array.from(this.deltaListeners)) {
      try {
        cb(ev);
      } catch {
        // ignore
      }
    }
  }

  public emitLibraryEvent(ev: LibrarySyncEvent): void {
    for (const cb of Array.from(this.libraryListeners)) {
      try {
        cb(ev);
      } catch {
        // ignore
      }
    }
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'report:ack') {
      const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
      const pending = this.pendingAcks.get(requestId);
      if (pending) {
        window.clearTimeout(pending.timer);
        this.pendingAcks.delete(requestId);
        if (msg.ok && msg.data && typeof msg.data === 'object') {
          pending.resolve({
            ok: true,
            id: String(msg.id ?? ''),
            syncVersion: Number(msg.syncVersion ?? 1),
            updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
            data: msg.data as Record<string, unknown>,
          });
        } else {
          pending.resolve(null);
        }
      }
      return;
    }

    if (type === 'presence:update') {
      const reportId = typeof msg.reportId === 'string' ? msg.reportId : '';
      if (this.currentRoom && reportId === this.currentRoom.reportId) {
        const incoming = Array.isArray(msg.inspectors)
          ? (msg.inspectors as LiveInspectorPresence[])
          : [];
        if (this.firestoreMode) {
          const bySession = new Map<string, LiveInspectorPresence>();
          for (const p of this.currentPresence) {
            bySession.set(p.sessionId, p);
          }
          const selfEntry = this.buildLocalPresenceEntry();
          if (selfEntry) {
            bySession.set(selfEntry.sessionId, selfEntry);
          }
          for (const p of incoming) {
            if (p && p.sessionId) {
              bySession.set(p.sessionId, p);
            }
          }
          this.notifyPresenceListeners(Array.from(bySession.values()));
        } else {
          this.notifyPresenceListeners(incoming);
        }
      }
      return;
    }

    if (type === 'report:delta') {
      const ev: ReportDeltaEvent = {
        reportId: String(msg.reportId ?? ''),
        sessionId: String(msg.sessionId ?? ''),
        editorName: String(msg.editorName ?? 'Inspector'),
        editorColor: String(msg.editorColor ?? '#059669'),
        syncVersion: Number(msg.syncVersion ?? 1),
        updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
        changedItemNumbers: Array.isArray(msg.changedItemNumbers)
          ? (msg.changedItemNumbers as number[]).filter((n) =>
              Number.isInteger(n)
            )
          : [],
        changedMeta: Boolean(msg.changedMeta),
        changedSignOffKeys: Array.isArray(msg.changedSignOffKeys)
          ? (msg.changedSignOffKeys as SignOffRoleKey[])
          : [],
        data:
          msg.data && typeof msg.data === 'object'
            ? (msg.data as Record<string, unknown>)
            : {},
      };
      this.emitReportDelta(ev);
      return;
    }

    if (type === 'report:state') {
      const ev: ReportStateEvent = {
        reportId: String(msg.reportId ?? ''),
        exists: Boolean(msg.exists && msg.data),
        data:
          msg.data && typeof msg.data === 'object'
            ? (msg.data as Record<string, unknown>)
            : null,
        photos: Array.isArray(msg.photos)
          ? (msg.photos as Array<{ id: string; data: Record<string, unknown> }>)
          : [],
      };
      for (const cb of Array.from(this.stateListeners)) {
        try {
          cb(ev);
        } catch {
          // ignore
        }
      }
      return;
    }

    if (type === 'photos:updated') {
      const ev: PhotosUpdatedEvent = {
        reportId: String(msg.reportId ?? ''),
        action: msg.action === 'delete' ? 'delete' : 'upsert',
        sessionId: String(msg.sessionId ?? ''),
        editorName: String(msg.editorName ?? 'Inspector'),
        updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
        photoIds: Array.isArray(msg.photoIds)
          ? (msg.photoIds as string[]).map(String)
          : [],
        addedPhotos: Array.isArray(msg.addedPhotos)
          ? (msg.addedPhotos as Array<{
              id: string;
              data: Record<string, unknown>;
            }>)
          : undefined,
        deletedPhotoIds: Array.isArray(msg.deletedPhotoIds)
          ? (msg.deletedPhotoIds as string[]).map(String)
          : undefined,
      };
      this.emitPhotosUpdated(ev);
      return;
    }

    if (
      type === 'library:report_updated' ||
      type === 'library:report_deleted' ||
      type === 'library:photos_updated' ||
      type === 'library:vault_updated'
    ) {
      const mappedType = type.replace('library:', '') as LibrarySyncEvent['type'];
      const ev: LibrarySyncEvent = {
        type: mappedType,
        reportId: typeof msg.reportId === 'string' ? msg.reportId : undefined,
        updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
        data:
          msg.data && typeof msg.data === 'object'
            ? (msg.data as Record<string, unknown>)
            : undefined,
      };
      this.emitLibraryEvent(ev);
    }
  }

  public joinReport(
    reportId: string,
    info: {
      sessionId: string;
      inspectorName: string;
      email: string;
    }
  ): void {
    const prevReportId = this.currentRoom?.reportId;
    const prevSessionId = this.currentRoom?.sessionId;
    const sameRoom = prevReportId === reportId;

    if (
      !sameRoom &&
      prevReportId &&
      prevSessionId &&
      this.firestoreMode &&
      isFirestoreEnabled &&
      !this.firestoreWriteQuotaExhausted
    ) {
      void deleteDoc(
        doc(db, 'reports', prevReportId, 'presence', prevSessionId)
      ).catch(() => undefined);
    }

    this.currentRoom = {
      reportId,
      sessionId: info.sessionId,
      inspectorName: info.inspectorName || 'Inspector',
      email: info.email || '',
      activeItemNumber: sameRoom ? this.currentRoom?.activeItemNumber ?? null : null,
      activeSectionCode: sameRoom ? this.currentRoom?.activeSectionCode ?? null : null,
    };

    this.start();

    if (!sameRoom) {
      const selfEntry = this.buildLocalPresenceEntry();
      this.notifyPresenceListeners(selfEntry ? [selfEntry] : []);
    }

    if (this.firestoreMode) {
      this.ensureFirestoreRoomPresence();
    }

    this.sendRaw({
      type: 'presence:join',
      ...this.currentRoom,
    });
  }

  public updateFocus(
    activeItemNumber: number | null,
    activeSectionCode: string | null = null
  ): void {
    if (!this.currentRoom) return;
    if (
      this.currentRoom.activeItemNumber === activeItemNumber &&
      this.currentRoom.activeSectionCode === activeSectionCode
    ) {
      return;
    }
    this.currentRoom = {
      ...this.currentRoom,
      activeItemNumber,
      activeSectionCode,
    };

    const updatedList = this.currentPresence.map((p) =>
      p.sessionId === this.currentRoom?.sessionId
        ? {
            ...p,
            activeItemNumber,
            activeSectionCode,
            lastSeenAt: new Date().toISOString(),
          }
        : p
    );
    this.notifyPresenceListeners(updatedList);

    this.sendRaw({
      type: 'presence:focus',
      reportId: this.currentRoom.reportId,
      activeItemNumber,
      activeSectionCode,
    });

    if (this.firestoreMode) {
      if (this.firestoreFocusDebounceTimer !== null) {
        window.clearTimeout(this.firestoreFocusDebounceTimer);
      }
      this.firestoreFocusDebounceTimer = window.setTimeout(() => {
        this.firestoreFocusDebounceTimer = null;
        this.syncFirestorePresenceNow();
      }, 450);
    }
  }

  public requestReportSync(reportId: string): void {
    this.sendRaw({
      type: 'report:sync_request',
      reportId,
    });
  }

  public sendReportPatch(
    reportId: string,
    payload: PatchReportPayload
  ): Promise<PatchReportAck | null> {
    if (!this.isConnected()) {
      return Promise.resolve(null);
    }

    const requestId = `req-${Date.now()}-${++this.reqCounter}`;
    return new Promise<PatchReportAck | null>((resolve) => {
      const timer = window.setTimeout(() => {
        this.pendingAcks.delete(requestId);
        resolve(null);
      }, 3500);

      this.pendingAcks.set(requestId, { resolve, timer });
      const sent = this.sendRaw({
        type: 'report:patch',
        requestId,
        reportId,
        ...payload,
      });

      if (!sent) {
        window.clearTimeout(timer);
        this.pendingAcks.delete(requestId);
        resolve(null);
      }
    });
  }

  public subscribeStatus(
    cb: (status: RealtimeConnectionStatus) => void
  ): () => void {
    this.start();
    this.statusListeners.add(cb);
    cb(this.status);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  public subscribePresence(
    cb: (list: LiveInspectorPresence[]) => void
  ): () => void {
    this.start();
    this.presenceListeners.add(cb);
    cb(this.currentPresence);
    return () => {
      this.presenceListeners.delete(cb);
    };
  }

  public subscribeReportDelta(cb: (ev: ReportDeltaEvent) => void): () => void {
    this.start();
    this.deltaListeners.add(cb);
    return () => {
      this.deltaListeners.delete(cb);
    };
  }

  public subscribeReportState(cb: (ev: ReportStateEvent) => void): () => void {
    this.start();
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  public subscribePhotosUpdated(
    cb: (ev: PhotosUpdatedEvent) => void
  ): () => void {
    this.start();
    this.photosListeners.add(cb);
    return () => {
      this.photosListeners.delete(cb);
    };
  }

  public subscribeLibraryEvents(
    cb: (ev: LibrarySyncEvent) => void
  ): () => void {
    this.start();
    this.libraryListeners.add(cb);
    return () => {
      this.libraryListeners.delete(cb);
    };
  }

  public subscribeReconnect(cb: () => void): () => void {
    this.start();
    this.reconnectListeners.add(cb);
    return () => {
      this.reconnectListeners.delete(cb);
    };
  }
}

export const realtimeSync = new RealtimeSyncClient();
