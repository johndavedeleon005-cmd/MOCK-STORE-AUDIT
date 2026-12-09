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

class RealtimeSyncClient {
  private ws: WebSocket | null = null;
  private status: RealtimeConnectionStatus = 'disconnected';
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private started = false;
  private reqCounter = 0;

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
      window.addEventListener('online', () => {
        if (this.started && this.status !== 'connected') {
          this.reconnectAttempts = 0;
          this.connect();
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (
          document.visibilityState === 'visible' &&
          this.started &&
          (!this.ws || this.ws.readyState !== WebSocket.OPEN)
        ) {
          this.reconnectAttempts = 0;
          this.connect();
        }
      });
    }
  }

  public start(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }
    if (this.disabled) {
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

  private disabled = false;

  public disable(): void {
    this.disabled = true;
    this.started = false;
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
    this.setStatus('disconnected');
  }

  public getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  public isConnected(): boolean {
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

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/realtime`;
  }

  private connect(): void {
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
          for (const cb of Array.from(this.reconnectListeners)) {
            try {
              cb();
            } catch {
              // ignore
            }
          }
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
        // Fail any in-flight WS acks immediately so callers can fall back to HTTP cleanly
        for (const [reqId, pending] of Array.from(this.pendingAcks.entries())) {
          window.clearTimeout(pending.timer);
          pending.resolve(null);
          this.pendingAcks.delete(reqId);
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
        const list = Array.isArray(msg.inspectors)
          ? (msg.inspectors as LiveInspectorPresence[])
          : [];
        this.currentPresence = list;
        for (const cb of Array.from(this.presenceListeners)) {
          try {
            cb(list);
          } catch {
            // ignore
          }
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
      for (const cb of Array.from(this.deltaListeners)) {
        try {
          cb(ev);
        } catch {
          // ignore
        }
      }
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
      for (const cb of Array.from(this.photosListeners)) {
        try {
          cb(ev);
        } catch {
          // ignore
        }
      }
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
      for (const cb of Array.from(this.libraryListeners)) {
        try {
          cb(ev);
        } catch {
          // ignore
        }
      }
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
    this.start();
    const sameRoom = this.currentRoom?.reportId === reportId;
    this.currentRoom = {
      reportId,
      sessionId: info.sessionId,
      inspectorName: info.inspectorName || 'Inspector',
      email: info.email || '',
      activeItemNumber: sameRoom ? this.currentRoom?.activeItemNumber ?? null : null,
      activeSectionCode: sameRoom ? this.currentRoom?.activeSectionCode ?? null : null,
    };
    if (!sameRoom) {
      this.currentPresence = [];
      for (const cb of Array.from(this.presenceListeners)) {
        try {
          cb([]);
        } catch {
          // ignore
        }
      }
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
    this.sendRaw({
      type: 'presence:focus',
      reportId: this.currentRoom.reportId,
      activeItemNumber,
      activeSectionCode,
    });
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
