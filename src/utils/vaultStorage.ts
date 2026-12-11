import type { AuditReport } from '../types/audit';
import {
  deduplicateImportedReportsAgainstLiveVault,
  reconcileVaultParentLinks,
} from './forensicLogic';

const DB_NAME = 'decksurgeon_vault_db';
const DB_VERSION = 2;
const LEGACY_STORE_NAME = 'audits';
const META_STORE_NAME = 'audit_meta';
const ASSET_STORE_NAME = 'audit_assets';
const VAULT_SYNC_CHANNEL_NAME = 'decksurgeon_vault_sync';
const GATE_STORAGE_KEY = 'decksurgeon_free_teardowns_used';
const MAX_THUMBNAIL_CHARS = 65_000;
const THUMB_MAX_WIDTH = 320;
const THUMB_MAX_HEIGHT = 200;

export interface VaultImportCommitResult {
  committedIncoming: AuditReport[];
  updatedExisting: AuditReport[];
  status: VaultPersistenceStatus;
}

function broadcastVaultSync(reason: string): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(VAULT_SYNC_CHANNEL_NAME);
    ch.postMessage({ type: 'vault_changed', reason, ts: Date.now() });
    ch.close();
  } catch {
    // BroadcastChannel unavailable in restricted contexts
  }
}

export function subscribeVaultCrossTabSync(onChange: () => void): () => void {
  try {
    if (typeof BroadcastChannel === 'undefined') {
      return () => undefined;
    }
    const ch = new BroadcastChannel(VAULT_SYNC_CHANNEL_NAME);
    ch.onmessage = (evt) => {
      if (evt?.data?.type === 'vault_changed') {
        onChange();
      }
    };
    return () => {
      try {
        ch.close();
      } catch {
        // Ignore close errors
      }
    };
  } catch {
    return () => undefined;
  }
}

export interface VaultPersistenceStatus {
  mode: 'indexeddb' | 'memory_fallback';
  warning: string | null;
}

export interface VaultDurabilitySummary {
  mode: 'indexeddb' | 'memory_fallback';
  durableCount: number;
  pendingCount: number;
  sessionOnlyCount: number;
  pendingIds: string[];
  sessionOnlyIds: string[];
}

export interface VaultDeleteResult {
  deleted: boolean;
  durable: boolean;
  warning: string | null;
}

interface SlideAssetRecord {
  key: string;
  auditId: string;
  slideIndex: number;
  imageDataUrl: string;
}

interface PendingMetaEntry {
  revision: number;
  summary: AuditReport;
}

const inMemoryMeta = new Map<string, AuditReport>();
const inMemoryAssets = new Map<string, string>();
const metaRevisionById = new Map<string, number>();
const pendingMetaWrites = new Map<string, PendingMetaEntry>();
const pendingAssetAudits = new Map<string, SlideAssetRecord[]>();
const pendingDeletes = new Set<string>();
const thumbnailCache = new Map<string, string | null>();

let inMemoryCreditsUsed = 0;
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let idbUnavailable = false;
let persistenceStatus: VaultPersistenceStatus = {
  mode: 'indexeddb',
  warning: null,
};

const SESSION_FALLBACK_WARNING =
  "Browser storage is blocked or full (private browsing or disk quota). Running in temporary in-memory mode — audits won't persist after closing this tab. Export (.decksurgeon.json) to save permanently.";

const PARTIAL_WRITE_WARNING =
  'Some slide images or edits have not finished committing to IndexedDB. Keep this tab open or export (.decksurgeon.json) to avoid data loss.';

function assetKey(auditId: string, slideIndex: number): string {
  return `${auditId}:${slideIndex}`;
}

function getIndexedDbFactory(): IDBFactory | null {
  try {
    const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    return factory && typeof factory.open === 'function' ? factory : null;
  } catch {
    return null;
  }
}

function hasPendingWork(): boolean {
  return (
    pendingMetaWrites.size > 0 ||
    pendingAssetAudits.size > 0 ||
    pendingDeletes.size > 0
  );
}

function setMemoryFallback(customWarning?: string): VaultPersistenceStatus {
  persistenceStatus = {
    mode: 'memory_fallback',
    warning: customWarning ?? SESSION_FALLBACK_WARNING,
  };
  return persistenceStatus;
}

function refreshPersistenceStatusAfterSuccess(): VaultPersistenceStatus {
  if (!hasPendingWork()) {
    persistenceStatus = { mode: 'indexeddb', warning: null };
  } else {
    persistenceStatus = {
      mode: 'memory_fallback',
      warning:
        pendingAssetAudits.size > 0
          ? PARTIAL_WRITE_WARNING
          : persistenceStatus.warning ?? PARTIAL_WRITE_WARNING,
    };
  }
  return persistenceStatus;
}

function nextMetaRevision(auditId: string): number {
  const next = (metaRevisionById.get(auditId) ?? 0) + 1;
  metaRevisionById.set(auditId, next);
  return next;
}

function isBoundedThumbnail(dataUrl: string | null | undefined): boolean {
  return (
    typeof dataUrl === 'string' &&
    dataUrl.length > 0 &&
    dataUrl.length <= MAX_THUMBNAIL_CHARS
  );
}

/**
 * Generates a bounded <= ~48KB JPEG thumbnail once from Slide 0 so audit_meta rows
 * and Vault listings never carry multi-megabyte full-resolution slide images.
 */
async function generateBoundedThumbnail(
  auditId: string,
  sourceImageUrl: string | null | undefined
): Promise<string | null> {
  if (!sourceImageUrl || typeof sourceImageUrl !== 'string') {
    return null;
  }
  if (isBoundedThumbnail(sourceImageUrl)) {
    return sourceImageUrl;
  }

  const cacheKey = `${auditId}:${sourceImageUrl.length}:${sourceImageUrl.slice(0, 64)}`;
  if (thumbnailCache.has(cacheKey)) {
    return thumbnailCache.get(cacheKey) ?? null;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    // Non-browser environment: refuse to copy multi-MB full-res images into audit_meta
    thumbnailCache.set(cacheKey, null);
    return null;
  }

  try {
    const thumb = await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const natW = img.naturalWidth || THUMB_MAX_WIDTH;
          const natH = img.naturalHeight || THUMB_MAX_HEIGHT;
          const scale = Math.min(1, THUMB_MAX_WIDTH / natW, THUMB_MAX_HEIGHT / natH);
          const targetW = Math.max(1, Math.round(natW * scale));
          const targetH = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const encoded = canvas.toDataURL('image/jpeg', 0.72);
          canvas.width = 0;
          canvas.height = 0;
          resolve(isBoundedThumbnail(encoded) ? encoded : null);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = sourceImageUrl;
    });
    thumbnailCache.set(cacheKey, thumb);
    return thumb;
  } catch {
    thumbnailCache.set(cacheKey, null);
    return null;
  }
}

function buildMetaSummary(
  report: AuditReport,
  resolvedThumbnail?: string | null
): AuditReport {
  const existing = inMemoryMeta.get(report.id);
  const candidateThumb =
    (resolvedThumbnail !== undefined && isBoundedThumbnail(resolvedThumbnail)
      ? resolvedThumbnail
      : null) ??
    (isBoundedThumbnail(report.thumbnailDataUrl) ? report.thumbnailDataUrl : null) ??
    (isBoundedThumbnail(report.slides[0]?.imageDataUrl)
      ? report.slides[0]!.imageDataUrl
      : null) ??
    (isBoundedThumbnail(existing?.thumbnailDataUrl)
      ? existing!.thumbnailDataUrl
      : null);

  return {
    ...report,
    thumbnailDataUrl: candidateThumb,
    assetsLoaded: false,
    slides: report.slides.map((s) => ({
      ...s,
      imageDataUrl: null,
    })),
  };
}

function extractSlideAssets(report: AuditReport): SlideAssetRecord[] {
  const assets: SlideAssetRecord[] = [];
  for (const slide of report.slides) {
    if (typeof slide.imageDataUrl === 'string' && slide.imageDataUrl.length > 0) {
      assets.push({
        key: assetKey(report.id, slide.index),
        auditId: report.id,
        slideIndex: slide.index,
        imageDataUrl: slide.imageDataUrl,
      });
    }
  }
  return assets;
}

function hydrateReportWithAssets(
  meta: AuditReport,
  assetBySlideIndex: Map<number, string>,
  preferInMemoryAssets: boolean
): AuditReport {
  return {
    ...meta,
    assetsLoaded: true,
    slides: meta.slides.map((slide) => {
      const memImg = inMemoryAssets.get(assetKey(meta.id, slide.index)) ?? null;
      const diskImg = assetBySlideIndex.get(slide.index) ?? null;
      const resolved = preferInMemoryAssets
        ? memImg ?? diskImg ?? null
        : diskImg ?? memImg ?? null;
      return {
        ...slide,
        imageDataUrl: slide.imageDataUrl ?? resolved,
      };
    }),
  };
}

function removeInMemoryAssetsForAudit(auditId: string): void {
  const prefix = `${auditId}:`;
  for (const key of Array.from(inMemoryAssets.keys())) {
    if (key.startsWith(prefix)) {
      inMemoryAssets.delete(key);
    }
  }
}

function sortByUpdatedDesc(records: AuditReport[]): AuditReport[] {
  return [...records].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (cachedDbPromise) return cachedDbPromise;
  const idbFactory = getIndexedDbFactory();
  if (!idbFactory) {
    idbUnavailable = true;
    setMemoryFallback();
    return Promise.resolve(null);
  }

  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(db);
    };

    const timeoutId =
      typeof setTimeout !== 'undefined'
        ? setTimeout(() => {
            idbUnavailable = true;
            setMemoryFallback();
            cachedDbPromise = null;
            finish(null);
          }, 2500)
        : null;

    const clearTimer = () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
    };

    try {
      const req = idbFactory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const tx = req.transaction;

        const metaStore = db.objectStoreNames.contains(META_STORE_NAME)
          ? tx!.objectStore(META_STORE_NAME)
          : (() => {
              const store = db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
              store.createIndex('updatedAt', 'updatedAt', { unique: false });
              return store;
            })();

        const assetStore = db.objectStoreNames.contains(ASSET_STORE_NAME)
          ? tx!.objectStore(ASSET_STORE_NAME)
          : (() => {
              const store = db.createObjectStore(ASSET_STORE_NAME, { keyPath: 'key' });
              store.createIndex('auditId', 'auditId', { unique: false });
              return store;
            })();

        // Migrate legacy v1 monolithic `audits` store into split `audit_meta` + `audit_assets`
        if (db.objectStoreNames.contains(LEGACY_STORE_NAME) && tx) {
          const legacyStore = tx.objectStore(LEGACY_STORE_NAME);
          const cursorReq = legacyStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const record = cursor.value as AuditReport;
            if (record && typeof record.id === 'string') {
              const assets = extractSlideAssets(record);
              for (const asset of assets) {
                assetStore.put(asset);
              }
              metaStore.put(buildMetaSummary(record));
            }
            cursor.delete();
            cursor.continue();
          };
        }
      };

      req.onsuccess = () => {
        clearTimer();
        idbUnavailable = false;
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        db.onclose = () => {
          cachedDbPromise = null;
        };
        if (!hasPendingWork()) {
          persistenceStatus = { mode: 'indexeddb', warning: null };
        }
        finish(db);
      };

      req.onblocked = () => {
        clearTimer();
        idbUnavailable = true;
        setMemoryFallback();
        cachedDbPromise = null;
        finish(null);
      };

      req.onerror = () => {
        clearTimer();
        idbUnavailable = true;
        setMemoryFallback();
        cachedDbPromise = null;
        finish(null);
      };
    } catch {
      clearTimer();
      idbUnavailable = true;
      setMemoryFallback();
      cachedDbPromise = null;
      finish(null);
    }
  });

  return cachedDbPromise;
}

export function getVaultPersistenceStatus(): VaultPersistenceStatus {
  return persistenceStatus;
}

export function hasPendingVaultWrites(): boolean {
  return hasPendingWork();
}

/**
 * Computes truthful per-report durability counts so Vault headers and cards never
 * mislabel temporary in-memory or pending-sync audits as durably persisted.
 */
export function getVaultDurabilitySummary(auditIds: string[]): VaultDurabilitySummary {
  const pendingIds: string[] = [];
  const sessionOnlyIds: string[] = [];
  let durableCount = 0;

  for (const id of auditIds) {
    if (idbUnavailable) {
      sessionOnlyIds.push(id);
    } else if (pendingMetaWrites.has(id) || pendingAssetAudits.has(id)) {
      pendingIds.push(id);
    } else {
      durableCount++;
    }
  }

  const effectiveMode: 'indexeddb' | 'memory_fallback' =
    idbUnavailable ||
    persistenceStatus.mode === 'memory_fallback' ||
    pendingIds.length > 0 ||
    sessionOnlyIds.length > 0
      ? 'memory_fallback'
      : 'indexeddb';

  return {
    mode: effectiveMode,
    durableCount,
    pendingCount: pendingIds.length,
    sessionOnlyCount: sessionOnlyIds.length,
    pendingIds,
    sessionOnlyIds,
  };
}

/**
 * Flush any previously failed asset batches or metadata writes to IndexedDB before
 * reporting durable status.
 */
async function flushOtherPendingAssets(db: IDBDatabase, skipAuditId?: string): Promise<void> {
  const entries = Array.from(pendingAssetAudits.entries()).filter(
    ([id]) => id !== skipAuditId && !pendingDeletes.has(id)
  );
  if (entries.length === 0) return;

  for (const [auditId, assets] of entries) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      try {
        const tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
        const metaStore = tx.objectStore(META_STORE_NAME);
        const assetStore = tx.objectStore(ASSET_STORE_NAME);
        const pendingMeta = pendingMetaWrites.get(auditId);
        const summary = pendingMeta?.summary ?? inMemoryMeta.get(auditId);
        if (summary) {
          metaStore.put(summary);
        }
        for (const asset of assets) {
          assetStore.put(asset);
        }
        tx.oncomplete = () => {
          if (pendingAssetAudits.get(auditId) === assets) {
            pendingAssetAudits.delete(auditId);
          }
          if (pendingMeta && pendingMetaWrites.get(auditId)?.revision === pendingMeta.revision) {
            pendingMetaWrites.delete(auditId);
          }
          finish();
        };
        tx.onerror = finish;
        tx.onabort = finish;
      } catch {
        finish();
      }
    });
  }
}

export async function listAuditsFromVault(): Promise<AuditReport[]> {
  const db = await openVaultDb();
  if (!db) {
    const merged = new Map<string, AuditReport>();
    for (const [id, rec] of inMemoryMeta.entries()) {
      if (!pendingDeletes.has(id)) merged.set(id, rec);
    }
    for (const [id, entry] of pendingMetaWrites.entries()) {
      if (!pendingDeletes.has(id)) merged.set(id, entry.summary);
    }
    return sortByUpdatedDesc(Array.from(merged.values()));
  }

  return new Promise<AuditReport[]>((resolve) => {
    try {
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const store = tx.objectStore(META_STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const diskRecords = ((req.result as AuditReport[]) ?? []).map((rec) =>
          buildMetaSummary(rec)
        );
        const reconciled = new Map<string, AuditReport>();

        for (const rec of diskRecords) {
          if (!pendingDeletes.has(rec.id)) {
            reconciled.set(rec.id, rec);
          }
        }
        // Overlay uncommitted metadata writes so stale disk rows never clobber dirty memory state
        for (const [id, entry] of pendingMetaWrites.entries()) {
          if (!pendingDeletes.has(id)) {
            reconciled.set(id, entry.summary);
          }
        }

        inMemoryMeta.clear();
        for (const [id, rec] of reconciled.entries()) {
          inMemoryMeta.set(id, rec);
        }

        resolve(sortByUpdatedDesc(Array.from(reconciled.values())));
      };

      const fallbackRead = () => {
        setMemoryFallback();
        const merged = new Map<string, AuditReport>();
        for (const [id, rec] of inMemoryMeta.entries()) {
          if (!pendingDeletes.has(id)) merged.set(id, rec);
        }
        for (const [id, entry] of pendingMetaWrites.entries()) {
          if (!pendingDeletes.has(id)) merged.set(id, entry.summary);
        }
        resolve(sortByUpdatedDesc(Array.from(merged.values())));
      };

      req.onerror = fallbackRead;
      tx.onabort = fallbackRead;
    } catch {
      setMemoryFallback();
      const merged = new Map<string, AuditReport>();
      for (const [id, rec] of inMemoryMeta.entries()) {
        if (!pendingDeletes.has(id)) merged.set(id, rec);
      }
      for (const [id, entry] of pendingMetaWrites.entries()) {
        if (!pendingDeletes.has(id)) merged.set(id, entry.summary);
      }
      resolve(sortByUpdatedDesc(Array.from(merged.values())));
    }
  });
}

export async function loadFullAuditFromVault(id: string): Promise<AuditReport | null> {
  if (pendingDeletes.has(id)) return null;

  const pendingMeta = pendingMetaWrites.get(id)?.summary ?? null;
  const hasDirtyAssets = pendingAssetAudits.has(id);
  const db = await openVaultDb();

  if (!db) {
    const meta = pendingMeta ?? inMemoryMeta.get(id) ?? null;
    if (!meta) return null;
    return hydrateReportWithAssets(meta, new Map(), true);
  }

  return new Promise<AuditReport | null>((resolve) => {
    try {
      const tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readonly');
      const metaStore = tx.objectStore(META_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);

      let metaRecord: AuditReport | null = pendingMeta;
      const assetMap = new Map<number, string>();

      if (!metaRecord) {
        const metaReq = metaStore.get(id);
        metaReq.onsuccess = () => {
          metaRecord = (metaReq.result as AuditReport | undefined) ?? null;
        };
      }

      const assetReq = assetStore.index('auditId').getAll(id);
      assetReq.onsuccess = () => {
        const rows = (assetReq.result as SlideAssetRecord[]) ?? [];
        for (const row of rows) {
          if (typeof row.slideIndex === 'number' && typeof row.imageDataUrl === 'string') {
            assetMap.set(row.slideIndex, row.imageDataUrl);
          }
        }
      };

      tx.oncomplete = () => {
        const finalMeta = metaRecord ?? inMemoryMeta.get(id) ?? null;
        if (!finalMeta) {
          resolve(null);
          return;
        }
        resolve(hydrateReportWithAssets(finalMeta, assetMap, hasDirtyAssets));
      };

      const fallbackHydrate = () => {
        const finalMeta = pendingMeta ?? inMemoryMeta.get(id) ?? null;
        resolve(finalMeta ? hydrateReportWithAssets(finalMeta, new Map(), true) : null);
      };

      tx.onerror = fallbackHydrate;
      tx.onabort = fallbackHydrate;
    } catch {
      const finalMeta = pendingMeta ?? inMemoryMeta.get(id) ?? null;
      resolve(finalMeta ? hydrateReportWithAssets(finalMeta, new Map(), true) : null);
    }
  });
}

export async function exportAllHydratedAuditsFromVault(): Promise<AuditReport[]> {
  const summaries = await listAuditsFromVault();
  const hydrated: AuditReport[] = [];
  for (const summary of summaries) {
    const full = await loadFullAuditFromVault(summary.id);
    hydrated.push(full ?? summary);
  }
  return hydrated;
}

export async function saveAuditToVault(
  report: AuditReport,
  options?: { signal?: AbortSignal }
): Promise<VaultPersistenceStatus> {
  const signal = options?.signal;
  const createAbortError = () =>
    typeof DOMException !== 'undefined'
      ? new DOMException('Vault write aborted.', 'AbortError')
      : Object.assign(new Error('Vault write aborted.'), { name: 'AbortError' });

  if (signal?.aborted) {
    throw createAbortError();
  }

  const updated: AuditReport = {
    ...report,
    updatedAt: report.updatedAt || new Date().toISOString(),
  };

  const thumb = await generateBoundedThumbnail(
    updated.id,
    updated.thumbnailDataUrl ?? updated.slides[0]?.imageDataUrl ?? null
  );
  if (signal?.aborted) {
    throw createAbortError();
  }

  const summary = buildMetaSummary(updated, thumb);
  const assets = extractSlideAssets(updated);

  const db = await openVaultDb();
  if (signal?.aborted) {
    throw createAbortError();
  }

  // Snapshot prior in-memory state so aborting a queued/active IDB transaction rolls back completely
  const prevWasDeleted = pendingDeletes.has(updated.id);
  const prevMeta = inMemoryMeta.get(updated.id);
  const prevPendingMeta = pendingMetaWrites.get(updated.id);
  const prevPendingAssets = pendingAssetAudits.get(updated.id);
  const prevAssetValues = assets.map((a) => ({
    key: a.key,
    hadValue: inMemoryAssets.has(a.key),
    value: inMemoryAssets.get(a.key),
  }));

  const rollbackMemoryState = () => {
    if (prevWasDeleted) pendingDeletes.add(updated.id);
    else pendingDeletes.delete(updated.id);

    if (prevMeta !== undefined) inMemoryMeta.set(updated.id, prevMeta);
    else inMemoryMeta.delete(updated.id);

    if (prevPendingMeta !== undefined) pendingMetaWrites.set(updated.id, prevPendingMeta);
    else pendingMetaWrites.delete(updated.id);

    if (prevPendingAssets !== undefined) pendingAssetAudits.set(updated.id, prevPendingAssets);
    else pendingAssetAudits.delete(updated.id);

    for (const prev of prevAssetValues) {
      if (prev.hadValue && prev.value !== undefined) {
        inMemoryAssets.set(prev.key, prev.value);
      } else {
        inMemoryAssets.delete(prev.key);
      }
    }
  };

  const writeRev = nextMetaRevision(updated.id);

  pendingDeletes.delete(updated.id);
  inMemoryMeta.set(updated.id, summary);
  pendingMetaWrites.set(updated.id, { revision: writeRev, summary });

  if (assets.length > 0) {
    pendingAssetAudits.set(updated.id, assets);
    for (const asset of assets) {
      inMemoryAssets.set(asset.key, asset.imageDataUrl);
    }
  } else {
    pendingAssetAudits.delete(updated.id);
  }

  if (!db) {
    if (signal?.aborted) {
      rollbackMemoryState();
      throw createAbortError();
    }
    return setMemoryFallback();
  }

  return new Promise<VaultPersistenceStatus>((resolve, reject) => {
    let settled = false;
    let abortedBySignal = false;
    let tx: IDBTransaction | null = null;

    const cleanupListener = () => {
      if (signal) {
        signal.removeEventListener('abort', onSignalAbort);
      }
    };

    const finish = (status: VaultPersistenceStatus) => {
      if (settled) return;
      settled = true;
      cleanupListener();
      resolve(status);
    };

    const finishAbort = () => {
      if (settled) return;
      settled = true;
      cleanupListener();
      rollbackMemoryState();
      reject(createAbortError());
    };

    const onSignalAbort = () => {
      if (settled) return;
      abortedBySignal = true;
      try {
        tx?.abort();
      } catch {
        // Transaction may already be finalizing or aborted
      }
      finishAbort();
    };

    if (signal) {
      if (signal.aborted) {
        onSignalAbort();
        return;
      }
      signal.addEventListener('abort', onSignalAbort, { once: true });
    }

    try {
      tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const metaStore = tx.objectStore(META_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);

      metaStore.put(summary);
      for (const asset of assets) {
        assetStore.put(asset);
      }

      tx.oncomplete = async () => {
        if (abortedBySignal || settled) return;
        // Acknowledge ONLY this revision and asset batch
        if (pendingMetaWrites.get(updated.id)?.revision === writeRev) {
          pendingMetaWrites.delete(updated.id);
        }
        if (assets.length > 0 && pendingAssetAudits.get(updated.id) === assets) {
          pendingAssetAudits.delete(updated.id);
        }
        await flushOtherPendingAssets(db, updated.id);
        broadcastVaultSync('save');
        finish(refreshPersistenceStatusAfterSuccess());
      };

      const onFailure = () => {
        if (abortedBySignal) {
          finishAbort();
          return;
        }
        finish(setMemoryFallback(PARTIAL_WRITE_WARNING));
      };

      tx.onerror = onFailure;
      tx.onabort = onFailure;
    } catch {
      if (abortedBySignal) {
        finishAbort();
        return;
      }
      finish(setMemoryFallback(PARTIAL_WRITE_WARNING));
    }
  });
}

export interface VaultTransactionalMergeResult {
  report: AuditReport;
  status: VaultPersistenceStatus;
  hadExisting: boolean;
}

/**
 * Reads the latest durable Vault record (metadata + slide assets), merges it with `incoming`
 * via `mergeFn`, and writes the merged result ALL INSIDE ONE cross-tab-serialized IndexedDB
 * `readwrite` transaction (D4).
 *
 * Guarantees that a sibling tab holding a stale in-memory copy of a report can NEVER overwrite
 * a newer durable edit committed to IndexedDB by another tab.
 */
export async function mergeAndSaveAuditToVault(
  incoming: AuditReport,
  mergeFn: (incomingReport: AuditReport, latestDurable: AuditReport | null) => AuditReport
): Promise<VaultTransactionalMergeResult> {
  const incomingNormalized: AuditReport = {
    ...incoming,
    updatedAt: incoming.updatedAt || new Date().toISOString(),
  };

  // Pre-compute bounded thumbnail OUTSIDE the readwrite transaction so IDB tx never auto-commits
  const precomputedThumb = await generateBoundedThumbnail(
    incomingNormalized.id,
    incomingNormalized.thumbnailDataUrl ?? incomingNormalized.slides[0]?.imageDataUrl ?? null
  );

  const db = await openVaultDb();
  if (!db) {
    const existingMeta =
      pendingMetaWrites.get(incomingNormalized.id)?.summary ??
      inMemoryMeta.get(incomingNormalized.id) ??
      null;
    const existingHydrated = existingMeta
      ? hydrateReportWithAssets(existingMeta, new Map(), true)
      : null;
    const merged = mergeFn(incomingNormalized, existingHydrated);
    const thumb = isBoundedThumbnail(merged.thumbnailDataUrl)
      ? merged.thumbnailDataUrl
      : precomputedThumb;
    const summary = buildMetaSummary(merged, thumb);
    const assets = extractSlideAssets(merged);
    const writeRev = nextMetaRevision(merged.id);

    pendingDeletes.delete(merged.id);
    inMemoryMeta.set(merged.id, summary);
    pendingMetaWrites.set(merged.id, { revision: writeRev, summary });
    if (assets.length > 0) {
      pendingAssetAudits.set(merged.id, assets);
      for (const asset of assets) {
        inMemoryAssets.set(asset.key, asset.imageDataUrl);
      }
    } else {
      pendingAssetAudits.delete(merged.id);
    }

    return {
      report: merged,
      status: setMemoryFallback(),
      hadExisting: Boolean(existingHydrated),
    };
  }

  return new Promise<VaultTransactionalMergeResult>((resolve) => {
    let settled = false;
    let mergedResult: AuditReport = incomingNormalized;
    let hadExisting = false;
    let committedSummary: AuditReport | null = null;
    let committedAssets: SlideAssetRecord[] = [];
    let writeRev = 0;

    const finish = (result: VaultTransactionalMergeResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const fallbackToMemory = () => {
      const existingMeta =
        pendingMetaWrites.get(incomingNormalized.id)?.summary ??
        inMemoryMeta.get(incomingNormalized.id) ??
        null;
      const existingHydrated = existingMeta
        ? hydrateReportWithAssets(existingMeta, new Map(), true)
        : null;
      const merged = committedSummary ? mergedResult : mergeFn(incomingNormalized, existingHydrated);
      const thumb = isBoundedThumbnail(merged.thumbnailDataUrl)
        ? merged.thumbnailDataUrl
        : precomputedThumb;
      const summary = committedSummary ?? buildMetaSummary(merged, thumb);
      const assets = committedAssets.length > 0 ? committedAssets : extractSlideAssets(merged);
      const rev = writeRev || nextMetaRevision(merged.id);

      pendingDeletes.delete(merged.id);
      inMemoryMeta.set(merged.id, summary);
      pendingMetaWrites.set(merged.id, { revision: rev, summary });
      if (assets.length > 0) {
        pendingAssetAudits.set(merged.id, assets);
        for (const asset of assets) {
          inMemoryAssets.set(asset.key, asset.imageDataUrl);
        }
      }
      finish({
        report: merged,
        status: setMemoryFallback(PARTIAL_WRITE_WARNING),
        hadExisting: hadExisting || Boolean(existingHydrated),
      });
    };

    try {
      const tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const metaStore = tx.objectStore(META_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);

      let metaDone = false;
      let assetsDone = false;
      let diskMeta: AuditReport | null = null;
      const diskAssetMap = new Map<number, string>();

      const maybeWriteMerged = () => {
        if (!metaDone || !assetsDone) return;

        // Combine latest disk record with any uncommitted local dirty metadata (preferring newer updatedAt)
        const pendingLocalMeta = pendingMetaWrites.get(incomingNormalized.id)?.summary ?? null;
        let effectiveExistingMeta: AuditReport | null = diskMeta;
        if (pendingLocalMeta) {
          if (!effectiveExistingMeta) {
            effectiveExistingMeta = pendingLocalMeta;
          } else {
            const diskTs = Date.parse(effectiveExistingMeta.updatedAt || '') || 0;
            const pendingTs = Date.parse(pendingLocalMeta.updatedAt || '') || 0;
            if (pendingTs > diskTs) {
              effectiveExistingMeta = pendingLocalMeta;
            }
          }
        }

        const latestDurable = effectiveExistingMeta
          ? hydrateReportWithAssets(
              effectiveExistingMeta,
              diskAssetMap,
              pendingAssetAudits.has(incomingNormalized.id)
            )
          : null;
        hadExisting = Boolean(latestDurable);

        mergedResult = mergeFn(incomingNormalized, latestDurable);
        const finalThumb = isBoundedThumbnail(latestDurable?.thumbnailDataUrl)
          ? latestDurable!.thumbnailDataUrl
          : isBoundedThumbnail(mergedResult.thumbnailDataUrl)
            ? mergedResult.thumbnailDataUrl
            : precomputedThumb;

        committedSummary = buildMetaSummary(mergedResult, finalThumb);
        committedAssets = extractSlideAssets(mergedResult);
        writeRev = nextMetaRevision(mergedResult.id);

        pendingDeletes.delete(mergedResult.id);
        inMemoryMeta.set(mergedResult.id, committedSummary);
        pendingMetaWrites.set(mergedResult.id, { revision: writeRev, summary: committedSummary });
        if (committedAssets.length > 0) {
          pendingAssetAudits.set(mergedResult.id, committedAssets);
          for (const asset of committedAssets) {
            inMemoryAssets.set(asset.key, asset.imageDataUrl);
          }
        } else {
          pendingAssetAudits.delete(mergedResult.id);
        }

        metaStore.put(committedSummary);
        for (const asset of committedAssets) {
          assetStore.put(asset);
        }
      };

      const metaReq = metaStore.get(incomingNormalized.id);
      metaReq.onsuccess = () => {
        diskMeta = (metaReq.result as AuditReport | undefined) ?? null;
        metaDone = true;
        maybeWriteMerged();
      };

      const assetReq = assetStore.index('auditId').getAll(incomingNormalized.id);
      assetReq.onsuccess = () => {
        const rows = (assetReq.result as SlideAssetRecord[]) ?? [];
        for (const row of rows) {
          if (typeof row.slideIndex === 'number' && typeof row.imageDataUrl === 'string') {
            diskAssetMap.set(row.slideIndex, row.imageDataUrl);
          }
        }
        assetsDone = true;
        maybeWriteMerged();
      };

      tx.oncomplete = async () => {
        if (pendingMetaWrites.get(mergedResult.id)?.revision === writeRev) {
          pendingMetaWrites.delete(mergedResult.id);
        }
        if (
          committedAssets.length > 0 &&
          pendingAssetAudits.get(mergedResult.id) === committedAssets
        ) {
          pendingAssetAudits.delete(mergedResult.id);
        }
        await flushOtherPendingAssets(db, mergedResult.id);
        broadcastVaultSync('save');
        finish({
          report: mergedResult,
          status: refreshPersistenceStatusAfterSuccess(),
          hadExisting,
        });
      };

      tx.onerror = fallbackToMemory;
      tx.onabort = fallbackToMemory;
    } catch {
      fallbackToMemory();
    }
  });
}

/**
 * Persists metadata-only mutations (selected rewrite angle, inline edited copy,
 * objection proof checkboxes, Blink Test session). If this audit has uncommitted
 * dirty slide assets from an earlier failed save, retries both meta + assets atomically
 * so durability is NEVER falsely claimed when slide images are missing from IndexedDB.
 */
export async function saveAuditMetadataToVault(
  report: AuditReport
): Promise<VaultPersistenceStatus> {
  const updated: AuditReport = {
    ...report,
    updatedAt: report.updatedAt || new Date().toISOString(),
  };
  const existingThumb = inMemoryMeta.get(updated.id)?.thumbnailDataUrl;
  const thumb = isBoundedThumbnail(updated.thumbnailDataUrl)
    ? updated.thumbnailDataUrl
    : isBoundedThumbnail(existingThumb)
      ? existingThumb
      : await generateBoundedThumbnail(updated.id, updated.slides[0]?.imageDataUrl ?? null);

  const summary = buildMetaSummary(updated, thumb);
  const writeRev = nextMetaRevision(updated.id);

  pendingDeletes.delete(updated.id);
  inMemoryMeta.set(updated.id, summary);
  pendingMetaWrites.set(updated.id, { revision: writeRev, summary });

  // Capture any dirty assets that still need durable persistence for this audit
  const dirtyAssetsForSelf = pendingAssetAudits.get(updated.id) ?? null;

  const db = await openVaultDb();
  if (!db) return setMemoryFallback();

  return new Promise<VaultPersistenceStatus>((resolve) => {
    let settled = false;
    const finish = (status: VaultPersistenceStatus) => {
      if (settled) return;
      settled = true;
      resolve(status);
    };

    try {
      const storeNames = dirtyAssetsForSelf
        ? [META_STORE_NAME, ASSET_STORE_NAME]
        : [META_STORE_NAME];
      const tx = db.transaction(storeNames, 'readwrite');
      const metaStore = tx.objectStore(META_STORE_NAME);
      const putReq = metaStore.put(summary);

      if (dirtyAssetsForSelf) {
        const assetStore = tx.objectStore(ASSET_STORE_NAME);
        for (const asset of dirtyAssetsForSelf) {
          assetStore.put(asset);
        }
      }

      const onFailure = () => {
        finish(setMemoryFallback(PARTIAL_WRITE_WARNING));
      };

      putReq.onerror = onFailure;
      tx.onerror = onFailure;
      tx.onabort = onFailure;

      tx.oncomplete = async () => {
        if (pendingMetaWrites.get(updated.id)?.revision === writeRev) {
          pendingMetaWrites.delete(updated.id);
        }
        if (dirtyAssetsForSelf && pendingAssetAudits.get(updated.id) === dirtyAssetsForSelf) {
          pendingAssetAudits.delete(updated.id);
        }
        await flushOtherPendingAssets(db, updated.id);
        broadcastVaultSync('save');
        finish(refreshPersistenceStatusAfterSuccess());
      };
    } catch {
      finish(setMemoryFallback(PARTIAL_WRITE_WARNING));
    }
  });
}

export async function deleteAuditFromVault(id: string): Promise<VaultDeleteResult> {
  inMemoryMeta.delete(id);
  pendingMetaWrites.delete(id);
  pendingAssetAudits.delete(id);
  removeInMemoryAssetsForAudit(id);
  pendingDeletes.add(id);

  const db = await openVaultDb();
  if (!db) {
    const warn =
      persistenceStatus.warning ??
      'Removed from active session only — browser storage is unavailable, so deletions cannot be persisted to disk.';
    return { deleted: true, durable: false, warning: warn };
  }

  return new Promise<VaultDeleteResult>((resolve) => {
    let settled = false;
    const finish = (result: VaultDeleteResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const metaStore = tx.objectStore(META_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);

      metaStore.delete(id);

      const index = assetStore.index('auditId');
      const keyCursorReq = index.openKeyCursor(IDBKeyRange.only(id));
      keyCursorReq.onsuccess = () => {
        const cursor = keyCursorReq.result;
        if (!cursor) return;
        assetStore.delete(cursor.primaryKey);
        cursor.continue();
      };

      tx.oncomplete = () => {
        pendingDeletes.delete(id);
        refreshPersistenceStatusAfterSuccess();
        broadcastVaultSync('delete');
        finish({ deleted: true, durable: true, warning: null });
      };

      const onFailure = () => {
        const warn =
          'Deleted in this session, but browser storage failed to commit the delete. It may reappear after reload.';
        setMemoryFallback(warn);
        finish({ deleted: true, durable: false, warning: warn });
      };

      tx.onerror = onFailure;
      tx.onabort = onFailure;
    } catch {
      const warn =
        'Deleted in this session, but browser storage failed to commit the delete. It may reappear after reload.';
      setMemoryFallback(warn);
      finish({ deleted: true, durable: false, warning: warn });
    }
  });
}

/**
 * Atomically commits imported audits inside ONE cross-tab-serialized IndexedDB `readwrite`
 * transaction across `[audit_meta, audit_assets]`.
 *
 * - Pre-computes bounded thumbnails BEFORE opening the transaction so every IndexedDB request
 *   inside the transaction executes synchronously without yielding.
 * - Reads live committed IDs inside `tx` via `metaStore.getAll()`, deduplicates/remaps any
 *   conflicting IDs, reconciles v1->v2 parent links, inserts incoming records strictly with
 *   `metaStore.add()` (never overwriting an existing ID from a sibling tab), and retries cleanly
 *   if a `ConstraintError` occurs.
 */
export async function commitImportedAuditsToVault(
  incomingReports: AuditReport[],
  options?: { maxConflictRetries?: number }
): Promise<VaultImportCommitResult> {
  if (incomingReports.length === 0) {
    return {
      committedIncoming: [],
      updatedExisting: [],
      status: getVaultPersistenceStatus(),
    };
  }

  const maxRetries = Math.max(1, options?.maxConflictRetries ?? 3);

  // Pre-compute thumbnails OUTSIDE any IDB readwrite transaction so tx never auto-commits early
  const preparedIncoming: AuditReport[] = await Promise.all(
    incomingReports.map(async (report) => {
      const updatedAt = report.updatedAt || new Date().toISOString();
      const thumb = await generateBoundedThumbnail(
        report.id,
        report.thumbnailDataUrl ?? report.slides[0]?.imageDataUrl ?? null
      );
      return {
        ...report,
        updatedAt,
        thumbnailDataUrl: thumb ?? report.thumbnailDataUrl ?? null,
        assetsLoaded: true,
      };
    })
  );

  const commitToMemoryFallback = (customWarning?: string): VaultImportCommitResult => {
    const existingMap = new Map<string, AuditReport>();
    for (const [id, rec] of inMemoryMeta.entries()) {
      if (!pendingDeletes.has(id)) existingMap.set(id, rec);
    }
    for (const [id, entry] of pendingMetaWrites.entries()) {
      if (!pendingDeletes.has(id)) existingMap.set(id, entry.summary);
    }
    const existingSummaries = Array.from(existingMap.values());
    const liveExistingIds = new Set(existingSummaries.map((a) => a.id));
    const deduped = deduplicateImportedReportsAgainstLiveVault(preparedIncoming, liveExistingIds);
    const { reconciledIncoming, updatedExisting } = reconcileVaultParentLinks(
      deduped,
      existingSummaries
    );

    for (const rep of reconciledIncoming) {
      const summary = buildMetaSummary(rep, rep.thumbnailDataUrl);
      const assets = extractSlideAssets(rep);
      const rev = nextMetaRevision(rep.id);
      pendingDeletes.delete(rep.id);
      inMemoryMeta.set(rep.id, summary);
      pendingMetaWrites.set(rep.id, { revision: rev, summary });
      if (assets.length > 0) {
        pendingAssetAudits.set(rep.id, assets);
        for (const asset of assets) {
          inMemoryAssets.set(asset.key, asset.imageDataUrl);
        }
      }
    }
    for (const patched of updatedExisting) {
      const summary = buildMetaSummary(patched);
      const rev = nextMetaRevision(patched.id);
      inMemoryMeta.set(patched.id, summary);
      pendingMetaWrites.set(patched.id, { revision: rev, summary });
    }

    return {
      committedIncoming: reconciledIncoming.map((r) => ({ ...r, assetsLoaded: true })),
      updatedExisting,
      status: setMemoryFallback(customWarning),
    };
  };

  const db = await openVaultDb();
  if (!db) {
    return commitToMemoryFallback();
  }

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const attemptResult = await new Promise<
      | { ok: true; committedIncoming: AuditReport[]; updatedExisting: AuditReport[] }
      | { ok: false; retryableConstraint: boolean }
    >((resolve) => {
      let settled = false;
      let sawConstraintError = false;
      let committedIncoming: AuditReport[] = [];
      let updatedExisting: AuditReport[] = [];

      const finish = (
        res:
          | { ok: true; committedIncoming: AuditReport[]; updatedExisting: AuditReport[] }
          | { ok: false; retryableConstraint: boolean }
      ) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      try {
        const tx = db.transaction([META_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
        const metaStore = tx.objectStore(META_STORE_NAME);
        const assetStore = tx.objectStore(ASSET_STORE_NAME);

        const getAllReq = metaStore.getAll();
        getAllReq.onsuccess = () => {
          try {
            const diskRecords = ((getAllReq.result as AuditReport[]) ?? []).map((rec) =>
              buildMetaSummary(rec)
            );
            const liveMap = new Map<string, AuditReport>();
            for (const rec of diskRecords) {
              if (!pendingDeletes.has(rec.id)) {
                liveMap.set(rec.id, rec);
              }
            }
            for (const [id, entry] of pendingMetaWrites.entries()) {
              if (!pendingDeletes.has(id)) {
                liveMap.set(id, entry.summary);
              }
            }

            const existingSummaries = Array.from(liveMap.values());
            const liveExistingIds = new Set(existingSummaries.map((a) => a.id));

            // Strictly deduplicate against the LIVE cross-tab committed ID set inside this readwrite tx
            const deduped = deduplicateImportedReportsAgainstLiveVault(
              preparedIncoming,
              liveExistingIds
            );
            const reconciled = reconcileVaultParentLinks(deduped, existingSummaries);
            committedIncoming = reconciled.reconciledIncoming.map((r) => ({
              ...r,
              assetsLoaded: true,
            }));
            updatedExisting = reconciled.updatedExisting;

            for (const report of committedIncoming) {
              const summary = buildMetaSummary(report, report.thumbnailDataUrl);
              const addReq = metaStore.add(summary);
              addReq.onerror = () => {
                if (addReq.error?.name === 'ConstraintError') {
                  sawConstraintError = true;
                }
              };
              const assets = extractSlideAssets(report);
              for (const asset of assets) {
                assetStore.put(asset);
              }
            }

            for (const patched of updatedExisting) {
              const summary = buildMetaSummary(patched);
              metaStore.put(summary);
            }
          } catch {
            try {
              tx.abort();
            } catch {
              // ignore
            }
          }
        };

        tx.oncomplete = () => {
          // Synchronize in-memory cache with the committed records
          for (const report of committedIncoming) {
            const summary = buildMetaSummary(report, report.thumbnailDataUrl);
            pendingDeletes.delete(report.id);
            inMemoryMeta.set(report.id, summary);
            pendingMetaWrites.delete(report.id);
            pendingAssetAudits.delete(report.id);
            for (const asset of extractSlideAssets(report)) {
              inMemoryAssets.set(asset.key, asset.imageDataUrl);
            }
          }
          for (const patched of updatedExisting) {
            const summary = buildMetaSummary(patched);
            inMemoryMeta.set(patched.id, summary);
            pendingMetaWrites.delete(patched.id);
          }
          finish({ ok: true, committedIncoming, updatedExisting });
        };

        const handleTxFailure = () => {
          if (tx.error?.name === 'ConstraintError') {
            sawConstraintError = true;
          }
          finish({ ok: false, retryableConstraint: sawConstraintError });
        };

        tx.onerror = handleTxFailure;
        tx.onabort = handleTxFailure;
      } catch {
        finish({ ok: false, retryableConstraint: false });
      }
    });

    if (attemptResult.ok) {
      await flushOtherPendingAssets(db);
      broadcastVaultSync('import');
      return {
        committedIncoming: attemptResult.committedIncoming,
        updatedExisting: attemptResult.updatedExisting,
        status: refreshPersistenceStatusAfterSuccess(),
      };
    }

    if (!attemptResult.retryableConstraint) {
      return commitToMemoryFallback(PARTIAL_WRITE_WARNING);
    }
  }

  return commitToMemoryFallback(PARTIAL_WRITE_WARNING);
}

export function getFreeTeardownsUsed(): number {
  try {
    const raw = window.localStorage.getItem(GATE_STORAGE_KEY);
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        inMemoryCreditsUsed = parsed;
        return parsed;
      }
    }
  } catch {
    // Private browsing fallback
  }
  return inMemoryCreditsUsed;
}

export function incrementFreeTeardownsUsed(): number {
  const next = getFreeTeardownsUsed() + 1;
  inMemoryCreditsUsed = next;
  try {
    window.localStorage.setItem(GATE_STORAGE_KEY, String(next));
  } catch {
    // Private browsing fallback
  }
  return next;
}

/**
 * Internal test helper to reset module-level memory state between isolated unit tests.
 */
export function __resetVaultMemoryForTests(): void {
  inMemoryMeta.clear();
  inMemoryAssets.clear();
  metaRevisionById.clear();
  pendingMetaWrites.clear();
  pendingAssetAudits.clear();
  pendingDeletes.clear();
  thumbnailCache.clear();
  cachedDbPromise = null;
  idbUnavailable = false;
  persistenceStatus = { mode: 'indexeddb', warning: null };
}
