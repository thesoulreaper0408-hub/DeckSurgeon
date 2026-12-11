/**
 * Pure, deterministic state-machine helpers for DECKSURGEON's two-phase audit
 * operation durability, multi-operation recovery persistence, and abort confirmation.
 *
 * Decoupled from React/DOM globals so every edge case (blocked IndexedDB, truncated
 * HTTP 200 bodies, retryable 409/5xx responses, failed cancel requests, overlapping tabs)
 * is directly unit-testable in Node.
 */

import type { AuditReport } from '../types/audit';
import { isUsableCompleteAuditReport } from './reportValidation.ts';

export const PENDING_OP_KEY_PREFIX = 'decksurgeon_pending_op_v3:';
export const PENDING_OPS_STORAGE_KEY = 'decksurgeon_pending_ops_v2';
export const LEGACY_PENDING_OP_STORAGE_KEY = 'decksurgeon_pending_op_v1';
export const PENDING_OP_OWNER_LOCK_PREFIX = 'decksurgeon_op_owner:';
export const OWNER_LEASE_TTL_MS = 8_000;
export const OWNER_HEARTBEAT_INTERVAL_MS = 2_500;
export const PRE_REGISTRATION_404_GRACE_MS = 10_000;
export const CLOSED_OWNER_POST_FLIGHT_GRACE_MS = 5_000;

export type PendingOperationIntent = 'pending_audit' | 'claim' | 'cancel';
export type OwnerLockProbeState = 'held' | 'free' | 'unknown';

export interface PendingAuditOperation {
  operationId: string;
  quotaToken: string | null;
  assetTitle: string;
  intent: PendingOperationIntent;
  createdAt: string;
  updatedAt: string;
  ownerTabId?: string | null;
  ownerLeaseExpiresAt?: number | null;
  ownerClosed?: boolean;
  ownerLockBound?: boolean;
}

export interface PendingOpReconcileOptions {
  ownerLockState?: OwnerLockProbeState;
  /** @deprecated Prefer tri-state `ownerLockState` ('held' | 'free' | 'unknown'). */
  ownerLockHeld?: boolean;
  hasWebLocksSupport?: boolean;
}

export type CrossTabPendingOpDecision =
  | { action: 'cancel' }
  | { action: 'claim' }
  | { action: 'claim_after_takeover' }
  | { action: 'defer_to_owner'; retryAfterMs: number };

export interface StorageLike {
  readonly length?: number;
  key?(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface VaultPersistenceStatusLike {
  mode: 'indexeddb' | 'memory_fallback';
  warning: string | null;
}

const fallbackKeyIndex = new WeakMap<StorageLike, Set<string>>();

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Validates that a claimed/recovered HTTP report payload satisfies the single canonical
 * deep `AuditReport` schema (shared with `quotaStore.ts` and `App.tsx`).
 * Rejects empty objects (`{}`), identity stubs (`{ id, assetTitle }`), and hollow shells
 * (`slides: [{}]`, empty persona objects, zero pins/rewrites/objections) so neither
 * foreground nor background recovery ever saves or acknowledges an unusable report.
 */
export function isUsableAuditReportPayload(val: unknown): val is Record<string, unknown> {
  return isUsableCompleteAuditReport(val);
}

export function getPendingOpStorageKey(operationId: string): string {
  return `${PENDING_OP_KEY_PREFIX}${operationId}`;
}

export function getPendingOpOwnerLockName(operationId: string): string {
  return `${PENDING_OP_OWNER_LOCK_PREFIX}${operationId}`;
}

interface WebLockManagerLike {
  request<T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
    callback: (lock: unknown | null) => Promise<T> | T
  ): Promise<T>;
}

function getBrowserWebLocks(): WebLockManagerLike | null {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const locks = nav && 'locks' in nav ? (nav as unknown as { locks?: unknown }).locks : undefined;
    if (locks && typeof (locks as WebLockManagerLike).request === 'function') {
      return locks as WebLockManagerLike;
    }
  } catch {
    // Ignore restricted navigator environments
  }
  return null;
}

export function hasBrowserWebLocks(): boolean {
  return getBrowserWebLocks() !== null;
}

/**
 * Acquires an exclusive browser-engine Web Lock for an originating tab's pre-commit
 * `pending_audit` operation (D2/D3).
 *
 * Unlike JS timers/heartbeats, a Web Lock is held by the browser process even when the
 * originating tab's JS thread is paused in a debugger or frozen in the background, and is
 * automatically released by the browser the instant the tab closes, navigates, or crashes.
 */
export async function acquireOperationOwnerLock(
  operationId: string
): Promise<{ acquired: boolean; release: () => void }> {
  const locks = getBrowserWebLocks();
  if (!locks || !operationId) {
    return { acquired: false, release: () => {} };
  }

  let releaseLock: (() => void) | null = null;
  let releasedBeforeGrant = false;

  const granted = await new Promise<boolean>((resolveGranted) => {
    try {
      void locks
        .request(
          getPendingOpOwnerLockName(operationId),
          { mode: 'exclusive', ifAvailable: true },
          (lock) => {
            if (!lock) {
              resolveGranted(false);
              return;
            }
            if (releasedBeforeGrant) {
              resolveGranted(true);
              return;
            }
            return new Promise<void>((resolveHold) => {
              releaseLock = () => {
                releaseLock = null;
                resolveHold();
              };
              resolveGranted(true);
            });
          }
        )
        .catch(() => {
          resolveGranted(false);
        });
    } catch {
      resolveGranted(false);
    }
  });

  return {
    acquired: granted,
    release: () => {
      releasedBeforeGrant = true;
      if (releaseLock) {
        releaseLock();
      }
    },
  };
}

/**
 * Non-blocking tri-state cross-tab probe asking the browser lock manager whether the
 * originating tab currently holds the exclusive owner lock for `operationId`.
 *
 * Returns:
 * - `'held'`: browser lock manager confirmed the exclusive owner lock is actively held.
 * - `'free'`: browser lock manager affirmatively granted a non-blocking shared lock,
 *   proving the exclusive owner lock is no longer held.
 * - `'unknown'`: Web Locks API is unavailable, `operationId` is empty, or the lock
 *   request threw/rejected. Callers MUST fail closed on `'unknown'` (never claim or drop!).
 */
export async function probeOperationOwnerLock(operationId: string): Promise<OwnerLockProbeState> {
  if (!operationId) return 'unknown';
  const locks = getBrowserWebLocks();
  if (!locks) return 'unknown';
  try {
    const result = await locks.request(
      getPendingOpOwnerLockName(operationId),
      { mode: 'shared', ifAvailable: true },
      (lock) => (lock === null ? 'held' : 'free')
    );
    return result === 'held' || result === 'free' ? result : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Fail-closed boolean wrapper over `probeOperationOwnerLock`: returns `false` ONLY when
 * the lock manager affirmatively confirms `'free'`. Both `'held'` and `'unknown'` return `true`.
 */
export async function isOperationOwnerLockHeld(operationId: string): Promise<boolean> {
  return (await probeOperationOwnerLock(operationId)) !== 'free';
}

function normalizeIntent(raw: unknown): PendingOperationIntent {
  if (raw === 'cancel') return 'cancel';
  if (raw === 'pending_audit') return 'pending_audit';
  return 'claim';
}

function normalizePendingOp(raw: unknown): PendingAuditOperation | null {
  if (!isPlainRecord(raw)) return null;
  const opId = typeof raw.operationId === 'string' ? raw.operationId.trim() : '';
  if (opId.length < 8) return null;
  const nowIso = new Date().toISOString();
  const normalized: PendingAuditOperation = {
    operationId: opId,
    quotaToken: typeof raw.quotaToken === 'string' && raw.quotaToken.length > 0 ? raw.quotaToken : null,
    assetTitle: typeof raw.assetTitle === 'string' && raw.assetTitle.trim() ? raw.assetTitle : 'Audit',
    intent: normalizeIntent(raw.intent),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
  };
  if (typeof raw.ownerTabId === 'string' && raw.ownerTabId.trim().length > 0) {
    normalized.ownerTabId = raw.ownerTabId.trim();
  } else if (raw.ownerTabId === null) {
    normalized.ownerTabId = null;
  }
  if (typeof raw.ownerLeaseExpiresAt === 'number' && Number.isFinite(raw.ownerLeaseExpiresAt)) {
    normalized.ownerLeaseExpiresAt = raw.ownerLeaseExpiresAt;
  } else if (raw.ownerLeaseExpiresAt === null) {
    normalized.ownerLeaseExpiresAt = null;
  }
  if (typeof raw.ownerClosed === 'boolean') {
    normalized.ownerClosed = raw.ownerClosed;
  }
  if (typeof raw.ownerLockBound === 'boolean') {
    normalized.ownerLockBound = raw.ownerLockBound;
  }
  return normalized;
}

function getFallbackKeySet(storage: StorageLike): Set<string> {
  let set = fallbackKeyIndex.get(storage);
  if (!set) {
    set = new Set<string>();
    fallbackKeyIndex.set(storage, set);
  }
  return set;
}

function listPendingOpKeys(storage: StorageLike): string[] {
  const keys = new Set<string>();
  try {
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (typeof k === 'string' && k.startsWith(PENDING_OP_KEY_PREFIX)) {
          keys.add(k);
        }
      }
      return Array.from(keys);
    }
  } catch {
    // Fall back to tracked keys
  }
  for (const k of getFallbackKeySet(storage)) {
    if (k.startsWith(PENDING_OP_KEY_PREFIX)) {
      keys.add(k);
    }
  }
  return Array.from(keys);
}

/**
 * Persists a single v3 pending-op record and verifies it actually persisted via read-back.
 * Returns `false` if storage threw (e.g. `QuotaExceededError`) or dropped the write.
 */
function writeSinglePendingOpKey(storage: StorageLike, op: PendingAuditOperation): boolean {
  const key = getPendingOpStorageKey(op.operationId);
  try {
    const serialized = JSON.stringify(op);
    storage.setItem(key, serialized);
    const verifyRaw = storage.getItem(key);
    if (!verifyRaw) return false;
    const verified = normalizePendingOp(JSON.parse(verifyRaw));
    if (!verified || verified.operationId !== op.operationId || verified.intent !== op.intent) {
      return false;
    }
    if (op.ownerClosed === true && verified.ownerClosed !== true) {
      return false;
    }
    getFallbackKeySet(storage).add(key);
    return true;
  } catch {
    // Private browsing, QuotaExceededError, or blocked storage
    return false;
  }
}

function readLegacyV2Entries(storage: StorageLike): {
  rawPresent: boolean;
  entries: PendingAuditOperation[];
  readError: boolean;
  parseError: boolean;
} {
  let rawV2: string | null;
  try {
    rawV2 = storage.getItem(PENDING_OPS_STORAGE_KEY);
  } catch {
    // D8: Transient storage access failure is NOT malformed JSON — never delete the key!
    return { rawPresent: true, entries: [], readError: true, parseError: false };
  }
  if (!rawV2) return { rawPresent: false, entries: [], readError: false, parseError: false };
  try {
    const parsed = JSON.parse(rawV2) as unknown;
    const entries: PendingAuditOperation[] = [];
    if (isPlainRecord(parsed)) {
      for (const entry of Object.values(parsed)) {
        const normalized = normalizePendingOp(entry);
        if (normalized) entries.push(normalized);
      }
    }
    return { rawPresent: true, entries, readError: false, parseError: false };
  } catch {
    return { rawPresent: true, entries: [], readError: false, parseError: true };
  }
}

function readLegacyV1Entry(storage: StorageLike): {
  rawPresent: boolean;
  entry: PendingAuditOperation | null;
  readError: boolean;
  parseError: boolean;
} {
  let rawV1: string | null;
  try {
    rawV1 = storage.getItem(LEGACY_PENDING_OP_STORAGE_KEY);
  } catch {
    // D8: Transient storage access failure is NOT malformed JSON — never delete the key!
    return { rawPresent: true, entry: null, readError: true, parseError: false };
  }
  if (!rawV1) return { rawPresent: false, entry: null, readError: false, parseError: false };
  try {
    const parsed = JSON.parse(rawV1) as unknown;
    return { rawPresent: true, entry: normalizePendingOp(parsed), readError: false, parseError: false };
  } catch {
    return { rawPresent: true, entry: null, readError: false, parseError: true };
  }
}

function mergePendingOpRecord(
  base: PendingAuditOperation | null,
  incoming: PendingAuditOperation
): PendingAuditOperation {
  if (!base) return incoming;
  const effectiveIntent: PendingOperationIntent =
    base.intent === 'cancel' || incoming.intent === 'cancel'
      ? 'cancel'
      : base.intent === 'claim' || incoming.intent === 'claim'
        ? 'claim'
        : 'pending_audit';
  return {
    ...base,
    ...incoming,
    intent: effectiveIntent,
    quotaToken: incoming.quotaToken ?? base.quotaToken ?? null,
    assetTitle: incoming.assetTitle || base.assetTitle || 'Audit',
    createdAt: base.createdAt <= incoming.createdAt ? base.createdAt : incoming.createdAt,
    updatedAt: base.updatedAt >= incoming.updatedAt ? base.updatedAt : incoming.updatedAt,
    ownerTabId: incoming.ownerTabId !== undefined ? incoming.ownerTabId : base.ownerTabId,
    ownerLeaseExpiresAt:
      incoming.ownerLeaseExpiresAt !== undefined
        ? incoming.ownerLeaseExpiresAt
        : base.ownerLeaseExpiresAt,
    ownerClosed:
      base.ownerClosed === true || incoming.ownerClosed === true
        ? true
        : incoming.ownerClosed ?? base.ownerClosed,
    ownerLockBound:
      incoming.ownerLockBound !== undefined ? incoming.ownerLockBound : base.ownerLockBound,
  };
}

function readExistingV3PendingOp(
  storage: StorageLike,
  operationId: string
): {
  rawPresent: boolean;
  entry: PendingAuditOperation | null;
  readError: boolean;
  parseError: boolean;
} {
  const key = getPendingOpStorageKey(operationId);
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    // Transient destination read failure MUST NOT be treated as an absent key!
    return { rawPresent: true, entry: null, readError: true, parseError: false };
  }
  if (!raw) {
    return { rawPresent: false, entry: null, readError: false, parseError: false };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizePendingOp(parsed);
    if (!normalized) {
      return { rawPresent: true, entry: null, readError: false, parseError: true };
    }
    return { rawPresent: true, entry: normalized, readError: false, parseError: false };
  } catch {
    return { rawPresent: true, entry: null, readError: false, parseError: true };
  }
}

/**
 * Transparently migrates legacy monolithic v1/v2 pending-op keys into atomic
 * per-operation v3 keys so concurrent tabs never overwrite each other's handles.
 *
 * CRITICAL DURABILITY INVARIANT (D8):
 * NEVER deletes a legacy v1/v2 key on a transient `storage.getItem(...)` read error on
 * EITHER the legacy source key OR the v3 destination key, NEVER overwrites an unreadable
 * v3 destination key (which may hold a stronger `'cancel'` intent), and NEVER deletes
 * a legacy key unless EVERY valid entry from that key has been verified persisted in v3.
 */
function migrateLegacyPendingOps(storage: StorageLike): void {
  const migrateEntry = (entry: PendingAuditOperation): boolean => {
    const dest = readExistingV3PendingOp(storage, entry.operationId);
    if (dest.readError) {
      // Destination key threw on read — defer migration completely so we NEVER overwrite
      // an unreadable v3 `'cancel'` with an older legacy `'claim'` and NEVER delete legacy!
      return false;
    }
    if (!dest.entry) {
      return writeSinglePendingOpKey(storage, entry);
    }
    const merged = mergePendingOpRecord(dest.entry, entry);
    const needsUpgradeWrite =
      merged.intent !== dest.entry.intent ||
      merged.ownerClosed !== dest.entry.ownerClosed ||
      (dest.entry.quotaToken === null && merged.quotaToken !== null);
    if (needsUpgradeWrite) {
      return writeSinglePendingOpKey(storage, merged);
    }
    // Already safely persisted in v3 with equal or stronger intent
    return true;
  };

  const v2 = readLegacyV2Entries(storage);
  if (v2.rawPresent && !v2.readError && !v2.parseError) {
    let allV2Persisted = true;
    for (const entry of v2.entries) {
      if (!migrateEntry(entry)) {
        allV2Persisted = false;
      }
    }
    if (allV2Persisted) {
      try {
        storage.removeItem(PENDING_OPS_STORAGE_KEY);
      } catch {
        // Ignore storage cleanup failures
      }
    }
  } else if (v2.rawPresent && !v2.readError && v2.parseError) {
    try {
      storage.removeItem(PENDING_OPS_STORAGE_KEY);
    } catch {
      // Ignore cleanup failure for genuinely corrupted JSON key
    }
  }

  const v1 = readLegacyV1Entry(storage);
  if (v1.rawPresent && !v1.readError && !v1.parseError) {
    const v1Persisted = v1.entry ? migrateEntry(v1.entry) : true;
    if (v1Persisted) {
      try {
        storage.removeItem(LEGACY_PENDING_OP_STORAGE_KEY);
      } catch {
        // Ignore storage cleanup failures
      }
    }
  } else if (v1.rawPresent && !v1.readError && v1.parseError) {
    try {
      storage.removeItem(LEGACY_PENDING_OP_STORAGE_KEY);
    } catch {
      // Ignore cleanup failure for genuinely corrupted JSON key
    }
  }
}

/**
 * Reads a single operation's atomic v3 record directly by key, falling back to any
 * unmigrated legacy v1/v2 key (e.g. when localStorage was full during migration)
 * with strict cancel-wins merging.
 */
export function readPendingOperation(
  storage: StorageLike | null | undefined,
  operationId: string
): PendingAuditOperation | null {
  if (!storage || !operationId) return null;
  migrateLegacyPendingOps(storage);
  let result: PendingAuditOperation | null = null;
  try {
    const raw = storage.getItem(getPendingOpStorageKey(operationId));
    if (raw) {
      result = normalizePendingOp(JSON.parse(raw));
    }
  } catch {
    result = null;
  }

  // Fallback read from any unmigrated legacy keys (e.g., QuotaExceededError prevented v3 copy)
  const v2 = readLegacyV2Entries(storage);
  for (const entry of v2.entries) {
    if (entry.operationId === operationId) {
      result = mergePendingOpRecord(result, entry);
    }
  }
  const v1 = readLegacyV1Entry(storage);
  if (v1.entry && v1.entry.operationId === operationId) {
    result = mergePendingOpRecord(result, v1.entry);
  }
  return result;
}

/**
 * Returns all persisted pending audit operations sorted oldest-first across all atomic v3 keys
 * plus any retained unmigrated legacy v1/v2 keys (when storage was full).
 */
export function readPendingOperations(storage: StorageLike | null | undefined): PendingAuditOperation[] {
  if (!storage) return [];
  migrateLegacyPendingOps(storage);
  const byId = new Map<string, PendingAuditOperation>();
  for (const key of listPendingOpKeys(storage)) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const normalized = normalizePendingOp(JSON.parse(raw));
      if (normalized) {
        byId.set(normalized.operationId, mergePendingOpRecord(byId.get(normalized.operationId) ?? null, normalized));
      }
    } catch {
      // Ignore corrupt entry
    }
  }

  // Also include any unmigrated legacy entries retained due to full storage
  const v2 = readLegacyV2Entries(storage);
  for (const entry of v2.entries) {
    byId.set(entry.operationId, mergePendingOpRecord(byId.get(entry.operationId) ?? null, entry));
  }
  const v1 = readLegacyV1Entry(storage);
  if (v1.entry) {
    byId.set(v1.entry.operationId, mergePendingOpRecord(byId.get(v1.entry.operationId) ?? null, v1.entry));
  }

  return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Atomically inserts or updates ONLY `decksurgeon_pending_op_v3:<operationId>`.
 * Concurrent tabs writing distinct `operationId`s touch disjoint storage keys and NEVER
 * clobber each other. Enforces strict cancel-wins precedence unless `allowCancelOverride`
 * is explicitly passed after the server confirms `alreadyCommitted: true`.
 */
export function upsertPendingOperation(
  storage: StorageLike | null | undefined,
  op: Omit<PendingAuditOperation, 'updatedAt'> & { updatedAt?: string },
  options?: { allowCancelOverride?: boolean }
): PendingAuditOperation | null {
  if (!storage || !op.operationId) return null;
  migrateLegacyPendingOps(storage);

  // Fail closed if the existing v3 key is transiently unreadable and this write is not a
  // cancel or explicit server-confirmed override — never clobber an unreadable v3 cancel.
  const existingV3 = readExistingV3PendingOp(storage, op.operationId);
  if (existingV3.readError && op.intent !== 'cancel' && !options?.allowCancelOverride) {
    return null;
  }

  const existing = readPendingOperation(storage, op.operationId);
  let nextIntent: PendingOperationIntent = op.intent;
  if (
    existing?.intent === 'cancel' &&
    op.intent !== 'cancel' &&
    !options?.allowCancelOverride
  ) {
    // Cancel-wins invariant: a sibling tab or delayed response cannot downgrade 'cancel' to 'claim'
    nextIntent = 'cancel';
  }

  const nextRecord: PendingAuditOperation = {
    operationId: op.operationId,
    quotaToken: op.quotaToken ?? existing?.quotaToken ?? null,
    assetTitle: op.assetTitle || existing?.assetTitle || 'Audit',
    intent: nextIntent,
    createdAt: existing?.createdAt ?? op.createdAt,
    updatedAt: op.updatedAt ?? new Date().toISOString(),
  };

  const ownerTabId = op.ownerTabId !== undefined ? op.ownerTabId : existing?.ownerTabId;
  if (ownerTabId !== undefined) {
    nextRecord.ownerTabId = ownerTabId;
  }
  const ownerLeaseExpiresAt =
    op.ownerLeaseExpiresAt !== undefined
      ? op.ownerLeaseExpiresAt
      : existing?.ownerLeaseExpiresAt;
  if (ownerLeaseExpiresAt !== undefined) {
    nextRecord.ownerLeaseExpiresAt = ownerLeaseExpiresAt;
  }
  const ownerClosed =
    op.ownerClosed !== undefined ? op.ownerClosed : existing?.ownerClosed;
  if (ownerClosed !== undefined) {
    nextRecord.ownerClosed = ownerClosed;
  }
  const ownerLockBound =
    op.ownerLockBound !== undefined ? op.ownerLockBound : existing?.ownerLockBound;
  if (ownerLockBound !== undefined) {
    nextRecord.ownerLockBound = ownerLockBound;
  }

  writeSinglePendingOpKey(storage, nextRecord);
  return nextRecord;
}

/**
 * Synchronously marks an active originator-owned pending operation as closed on
 * `pagehide`/`beforeunload`, handing off recovery authority cleanly to sibling tabs or reload.
 */
export function markPendingOperationOwnerClosed(
  storage: StorageLike | null | undefined,
  operationId: string,
  ownerTabId: string,
  nowMs = Date.now()
): PendingAuditOperation | null {
  if (!storage || !operationId) return null;
  const existing = readPendingOperation(storage, operationId);
  if (!existing) return null;
  if (existing.ownerTabId && existing.ownerTabId !== ownerTabId) {
    return existing;
  }
  const updated: PendingAuditOperation = {
    ...existing,
    ownerTabId: existing.ownerTabId ?? ownerTabId,
    ownerLeaseExpiresAt: 0,
    ownerClosed: true,
    updatedAt: new Date(nowMs).toISOString(),
  };
  writeSinglePendingOpKey(storage, updated);
  return updated;
}

function resolveOwnerLockState(options?: PendingOpReconcileOptions): OwnerLockProbeState | null {
  if (
    options?.ownerLockState === 'held' ||
    options?.ownerLockState === 'free' ||
    options?.ownerLockState === 'unknown'
  ) {
    return options.ownerLockState;
  }
  if (options?.ownerLockHeld === true) return 'held';
  if (options?.ownerLockHeld === false) {
    return options.hasWebLocksSupport === true ? 'free' : 'unknown';
  }
  return null;
}

/**
 * Decides how a tab running background recovery should handle a pending operation (D2/D3).
 *
 * - `intent === 'cancel'`: any tab may confirm cancellation with the server (0 credits).
 * - `intent === 'claim'`: already crossed the irrevocable commit boundary; any tab may recover.
 * - `intent === 'pending_audit'`: ONLY the owning tab — or a sibling/reload AFTER affirmative
 *   handoff (`op.ownerClosed === true` OR browser Web Lock affirmatively confirmed `'free'`) —
 *   may claim the server operation. When the lock probe returns `'held'` OR `'unknown'` (or a
 *   lock-bound handle lacks affirmative `'free'` confirmation), sibling tabs MUST fail closed
 *   and defer without ever calling `/api/audit/claim` or deleting the local handle.
 */
export function evaluatePendingOpReconcileAction(
  op: PendingAuditOperation,
  currentTabId: string,
  _nowMs = Date.now(),
  options?: PendingOpReconcileOptions
): CrossTabPendingOpDecision {
  if (op.intent === 'cancel') {
    return { action: 'cancel' };
  }
  if (op.intent === 'claim') {
    return { action: 'claim' };
  }

  // intent === 'pending_audit'
  if (op.ownerTabId && op.ownerTabId === currentTabId) {
    return { action: 'claim' };
  }

  const lockState = resolveOwnerLockState(options);

  // Browser-engine liveness authority: while the originator's exclusive Web Lock is held,
  // the originator is proven alive (even if paused/throttled) and Abort is open. NEVER charge!
  if (lockState === 'held') {
    return { action: 'defer_to_owner', retryAfterMs: 1_500 };
  }
  // Affirmative originator handoff written synchronously on pagehide/beforeunload
  if (op.ownerClosed === true) {
    return { action: 'claim_after_takeover' };
  }
  // Affirmative browser-engine lock release ONLY when the owner actually acquired the lock
  if (op.ownerLockBound === true && lockState === 'free') {
    return { action: 'claim_after_takeover' };
  }

  // D2 & D3: Never auto-transfer ownership based on a free lock after failed acquisition,
  // an expired heartbeat, an inconclusive lock probe, or an ownerless server-ready record.
  // Defer automatic charging so the originating tab retains Abort and surviving tabs offer
  // an explicit Finish/Cancel choice in Vault.
  return { action: 'defer_to_owner', retryAfterMs: 1_500 };
}

/**
 * Determines whether an HTTP 404 from `/api/audit/claim` is safe to treat as terminal
 * and delete the local handle (D3).
 *
 * A pre-registration `pending_audit` handle written before `POST /api/audit` reached the
 * server MUST NOT be deleted on an early/inconclusive 404 while ownership or registration
 * is uncertain, while the owner is alive, or within the registration/post-close grace window.
 */
export function shouldDropPendingOpOn404(
  op: PendingAuditOperation,
  currentTabId?: string,
  nowMs = Date.now(),
  options?: PendingOpReconcileOptions
): boolean {
  if (op.intent === 'cancel' || op.intent === 'claim') {
    return true;
  }

  const createdMs = Date.parse(op.createdAt || '') || 0;
  const updatedMs = Date.parse(op.updatedAt || '') || createdMs;

  if (currentTabId === undefined) {
    if (op.ownerClosed === true) {
      if (updatedMs > 0 && nowMs - updatedMs < CLOSED_OWNER_POST_FLIGHT_GRACE_MS) {
        return false;
      }
      return true;
    }
    return false;
  }

  const lockState = resolveOwnerLockState(options);
  if (lockState === 'held') {
    return false;
  }
  if (
    op.ownerTabId &&
    op.ownerTabId !== currentTabId &&
    lockState === 'unknown' &&
    op.ownerClosed !== true
  ) {
    return false;
  }

  const decision = evaluatePendingOpReconcileAction(op, currentTabId, nowMs, options);
  if (decision.action === 'defer_to_owner') {
    return false;
  }

  if (op.ownerClosed === true) {
    if (updatedMs > 0 && nowMs - updatedMs < CLOSED_OWNER_POST_FLIGHT_GRACE_MS) {
      return false;
    }
    return true;
  }

  if (createdMs > 0 && nowMs - createdMs < PRE_REGISTRATION_404_GRACE_MS) {
    return false;
  }
  return true;
}

/**
 * Atomically removes ONLY `decksurgeon_pending_op_v3:<operationId>` without touching sibling keys.
 * Also cleans up any unmigrated legacy v1/v2 occurrence of `operationId` if present.
 */
export function removePendingOperation(
  storage: StorageLike | null | undefined,
  operationId: string
): void {
  if (!storage || !operationId) return;
  migrateLegacyPendingOps(storage);
  const key = getPendingOpStorageKey(operationId);
  try {
    storage.removeItem(key);
    getFallbackKeySet(storage).delete(key);
  } catch {
    // Ignore storage failures
  }

  try {
    const v1 = readLegacyV1Entry(storage);
    if (!v1.readError && v1.entry && v1.entry.operationId === operationId) {
      storage.removeItem(LEGACY_PENDING_OP_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  try {
    const v2 = readLegacyV2Entries(storage);
    if (
      v2.rawPresent &&
      !v2.readError &&
      !v2.parseError &&
      v2.entries.some((e) => e.operationId === operationId)
    ) {
      const remaining = v2.entries.filter((e) => e.operationId !== operationId);
      if (remaining.length === 0) {
        storage.removeItem(PENDING_OPS_STORAGE_KEY);
      } else {
        const nextMap: Record<string, PendingAuditOperation> = {};
        for (const e of remaining) nextMap[e.operationId] = e;
        storage.setItem(PENDING_OPS_STORAGE_KEY, JSON.stringify(nextMap));
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Strict durability gate (Defect 1):
 * The client may send `POST /api/audit/ack-saved` and remove the local recovery handle
 * ONLY when the Vault write durably committed to IndexedDB and no Vault writes remain
 * unpersisted. In `memory_fallback` mode, the server copy and local recovery handle MUST
 * remain intact so a reload can recover the paid report without re-charging.
 */
export function shouldAckAndClearSavedOperation(
  vaultStatus: VaultPersistenceStatusLike | null | undefined,
  hasPendingWrites: boolean
): boolean {
  if (!vaultStatus) return false;
  return vaultStatus.mode === 'indexeddb' && !hasPendingWrites;
}

/**
 * Parses an HTTP response body as a JSON object strictly, distinguishing truncated/corrupt
 * responses (`parseOk: false`) from valid JSON payloads (`parseOk: true`).
 */
export function parseStrictJsonObject(rawText: string): {
  parseOk: boolean;
  data: Record<string, unknown>;
} {
  if (!rawText || !rawText.trim()) {
    return { parseOk: false, data: {} };
  }
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (isPlainRecord(parsed)) {
      return { parseOk: true, data: parsed };
    }
    return { parseOk: false, data: {} };
  } catch {
    return { parseOk: false, data: {} };
  }
}

export type ClaimOutcome =
  | { action: 'recovered'; report: Record<string, unknown> }
  | { action: 'drop_terminal'; reason: 'not_found' | 'aborted' | 'invalid_request' }
  | {
      action: 'retry_later';
      reason:
        | 'truncated_or_invalid_json'
        | 'missing_report_payload'
        | 'invalid_report_payload'
        | 'still_running'
        | 'transient_error';
    };

/**
 * Classifies a `POST /api/audit/claim` HTTP response so the client NEVER drops a pending
 * recovery handle on truncated HTTP 200 bodies, invalid/empty `report` bodies (`{}`),
 * network errors, retryable 409 running states, 429s, or 5xx errors (D1).
 */
export function classifyClaimHttpOutcome(params: {
  expectedOperationId?: string;
  status: number;
  parseOk: boolean;
  data: Record<string, unknown>;
}): ClaimOutcome {
  const { status, parseOk, data } = params;

  if (!parseOk) {
    // Truncated/corrupt body (even on HTTP 200!) is NEVER terminal
    return { action: 'retry_later', reason: 'truncated_or_invalid_json' };
  }

  const expectedOpId =
    typeof params.expectedOperationId === 'string' ? params.expectedOperationId.trim() : '';
  const responseOpId =
    typeof data.operationId === 'string' ? data.operationId.trim() : '';
  const operationMatches =
    !expectedOpId || (responseOpId.length > 0 && responseOpId === expectedOpId);

  if (status >= 200 && status < 300) {
    if (!operationMatches) {
      return { action: 'retry_later', reason: 'transient_error' };
    }
    if (isUsableAuditReportPayload(data.report)) {
      return { action: 'recovered', report: data.report };
    }
    if (data.report !== undefined && data.report !== null) {
      return { action: 'retry_later', reason: 'invalid_report_payload' };
    }
    return { action: 'retry_later', reason: 'missing_report_payload' };
  }

  if (status === 404) {
    if (data.terminal === 'not_found' && operationMatches) {
      return { action: 'drop_terminal', reason: 'not_found' };
    }
    return { action: 'retry_later', reason: 'transient_error' };
  }
  if (status === 410) {
    if (data.terminal === 'aborted' && operationMatches) {
      return { action: 'drop_terminal', reason: 'aborted' };
    }
    return { action: 'retry_later', reason: 'transient_error' };
  }
  if (status === 400) {
    if (data.terminal === 'invalid_request' && operationMatches) {
      return { action: 'drop_terminal', reason: 'invalid_request' };
    }
    return { action: 'retry_later', reason: 'transient_error' };
  }
  if (status === 409) {
    if (
      data.aborted === true &&
      data.running !== true &&
      data.terminal === 'aborted' &&
      operationMatches
    ) {
      return { action: 'drop_terminal', reason: 'aborted' };
    }
    return { action: 'retry_later', reason: 'still_running' };
  }

  return { action: 'retry_later', reason: 'transient_error' };
}

export type CancelOutcome =
  | { action: 'confirmed_aborted' }
  | { action: 'recover_committed'; report: Record<string, unknown> }
  | {
      action: 'unconfirmed';
      reason:
        | 'truncated_or_invalid_json'
        | 'committed_without_report'
        | 'ambiguous_response'
        | 'server_error';
    };

/**
 * Classifies a `POST /api/audit/cancel` HTTP response so the UI NEVER falsely declares
 * "Teardown aborted" or discards the recovery handle when cancellation failed or could
 * not be confirmed with the server.
 */
export function classifyCancelHttpOutcome(params: {
  expectedOperationId?: string;
  status: number;
  parseOk: boolean;
  data: Record<string, unknown>;
}): CancelOutcome {
  const { status, parseOk, data } = params;

  if (!parseOk) {
    return { action: 'unconfirmed', reason: 'truncated_or_invalid_json' };
  }

  const expectedOpId =
    typeof params.expectedOperationId === 'string' ? params.expectedOperationId.trim() : '';
  const responseOpId =
    typeof data.operationId === 'string' ? data.operationId.trim() : '';
  const operationMatches =
    !expectedOpId || (responseOpId.length > 0 && responseOpId === expectedOpId);

  if (!operationMatches) {
    return { action: 'unconfirmed', reason: 'ambiguous_response' };
  }

  if (status >= 200 && status < 300) {
    if (data.alreadyCommitted === true) {
      if (isUsableAuditReportPayload(data.report)) {
        return { action: 'recover_committed', report: data.report };
      }
      return { action: 'unconfirmed', reason: 'committed_without_report' };
    }
    if (data.aborted === true && data.alreadyCommitted !== true) {
      return { action: 'confirmed_aborted' };
    }
    return { action: 'unconfirmed', reason: 'ambiguous_response' };
  }

  if (
    (status === 404 || status === 410) &&
    (data.terminal === 'not_found' || data.terminal === 'aborted')
  ) {
    return { action: 'confirmed_aborted' };
  }

  return { action: 'unconfirmed', reason: 'server_error' };
}

export type InitialAuditOutcome =
  | { action: 'ready_to_claim'; operationId?: string }
  | { action: 'direct_report'; report: Record<string, unknown>; alreadyCommitted: boolean }
  | {
      action: 'reconcile_pending';
      reason: 'truncated_or_invalid_json' | 'incomplete_success_payload' | 'in_progress';
    }
  | { action: 'limit_reached'; errorMessage: string }
  | { action: 'aborted'; errorMessage: string }
  | { action: 'terminal_error'; errorMessage: string }
  | { action: 'transient_error'; retryable: boolean; errorMessage: string };

/**
 * Strictly classifies the first-phase `POST /api/audit` response.
 * A truncated HTTP 200 body or `409 in_progress` NEVER silently drops the operation handle
 * or discards work: it routes to explicit reconciliation using the same `operationId`.
 */
export function classifyInitialAuditHttpOutcome(params: {
  status: number;
  parseOk: boolean;
  data: Record<string, unknown>;
}): InitialAuditOutcome {
  const { status, parseOk, data } = params;
  const errorMessage =
    parseOk && typeof data.error === 'string' && data.error.trim().length > 0
      ? data.error.trim()
      : status > 0
        ? `Audit failed with HTTP ${status}.`
        : 'Network connection interrupted during teardown.';

  if (!parseOk) {
    if (status >= 200 && status < 300) {
      return { action: 'reconcile_pending', reason: 'truncated_or_invalid_json' };
    }
    if (status === 0 || status === 429 || status >= 500) {
      return { action: 'transient_error', retryable: true, errorMessage };
    }
    return { action: 'terminal_error', errorMessage };
  }

  if (status === 402 && data.limitReached === true) {
    return { action: 'limit_reached', errorMessage };
  }

  if (status === 409) {
    if (data.aborted === true && data.running !== true && data.inProgress !== true) {
      return { action: 'aborted', errorMessage };
    }
    return { action: 'reconcile_pending', reason: 'in_progress' };
  }

  if (status >= 200 && status < 300) {
    if (isUsableAuditReportPayload(data.report)) {
      return {
        action: 'direct_report',
        report: data.report,
        alreadyCommitted: data.alreadyCommitted === true,
      };
    }
    if (data.ready === true) {
      return {
        action: 'ready_to_claim',
        operationId:
          typeof data.operationId === 'string' && data.operationId.trim().length > 0
            ? data.operationId.trim()
            : undefined,
      };
    }
    return { action: 'reconcile_pending', reason: 'incomplete_success_payload' };
  }

  const isTransientStatus =
    status === 0 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504;
  const retryable = typeof data.retryable === 'boolean' ? data.retryable : isTransientStatus;
  if (retryable) {
    return { action: 'transient_error', retryable: true, errorMessage };
  }
  return { action: 'terminal_error', errorMessage };
}

/**
 * Merges a server-recovered `AuditReport` with an existing in-memory or Vault copy of the
 * same report ID so recovery restores missing base content/assets WITHOUT overwriting newer
 * local mutations (proof checkoffs, selected rewrite angles, custom edited copy, re-rolled
 * angles, or Blink Test sessions). Guaranteed idempotent across repeated recovery runs.
 */
export function mergeRecoveredReportWithLocal(
  serverReport: AuditReport,
  existingLocal: AuditReport | null | undefined
): AuditReport {
  if (!existingLocal || existingLocal.id !== serverReport.id) {
    return { ...serverReport, assetsLoaded: true };
  }

  const localTs = Date.parse(existingLocal.updatedAt || '') || 0;
  const serverTs = Date.parse(serverReport.updatedAt || '') || 0;
  const localIsNewerOrEqual = localTs >= serverTs;

  const localSlideByIndex = new Map(existingLocal.slides.map((s) => [s.index, s]));
  const mergedSlides = serverReport.slides.map((serverSlide) => {
    const localSlide = localSlideByIndex.get(serverSlide.index);
    return {
      ...serverSlide,
      imageDataUrl: localSlide?.imageDataUrl ?? serverSlide.imageDataUrl ?? null,
      naturalWidth: localSlide?.naturalWidth ?? serverSlide.naturalWidth ?? null,
      naturalHeight: localSlide?.naturalHeight ?? serverSlide.naturalHeight ?? null,
    };
  });

  const localObjById = new Map(existingLocal.objections.map((o) => [o.id, o]));
  const mergedObjections = serverReport.objections.map((serverObj) => {
    const localObj = localObjById.get(serverObj.id);
    if (!localObj) return serverObj;
    const proofAssetCompleted = localIsNewerOrEqual
      ? localObj.proofAssetCompleted
      : serverObj.proofAssetCompleted || localObj.proofAssetCompleted;
    return {
      ...serverObj,
      proofAssetCompleted,
    };
  });

  const localRewriteById = new Map(existingLocal.rewrites.map((b) => [b.id, b]));
  const mergedRewrites = serverReport.rewrites.map((serverBlock) => {
    const localBlock = localRewriteById.get(serverBlock.id);
    if (!localBlock) return serverBlock;

    const mergedCustomEditedCopy: Record<1 | 2 | 3, string | null> = {
      1: serverBlock.customEditedCopy?.[1] ?? null,
      2: serverBlock.customEditedCopy?.[2] ?? null,
      3: serverBlock.customEditedCopy?.[3] ?? null,
    };
    for (const rank of [1, 2, 3] as const) {
      const localVal = localBlock.customEditedCopy?.[rank];
      if (typeof localVal === 'string') {
        if (localIsNewerOrEqual || mergedCustomEditedCopy[rank] === null) {
          mergedCustomEditedCopy[rank] = localVal;
        }
      }
    }

    const useLocalAngles =
      localIsNewerOrEqual && Array.isArray(localBlock.angles) && localBlock.angles.length === 3;
    const selectedAngleRank =
      localIsNewerOrEqual || localBlock.selectedAngleRank !== serverBlock.selectedAngleRank
        ? localBlock.selectedAngleRank
        : serverBlock.selectedAngleRank;

    return {
      ...serverBlock,
      angles: useLocalAngles ? localBlock.angles : serverBlock.angles,
      selectedAngleRank,
      customEditedCopy: mergedCustomEditedCopy,
    };
  });

  let mergedBlink = serverReport.lastBlinkTestSession;
  if (existingLocal.lastBlinkTestSession) {
    if (!serverReport.lastBlinkTestSession) {
      mergedBlink = existingLocal.lastBlinkTestSession;
    } else {
      const localBlinkTs = Date.parse(existingLocal.lastBlinkTestSession.completedAt || '') || 0;
      const serverBlinkTs = Date.parse(serverReport.lastBlinkTestSession.completedAt || '') || 0;
      mergedBlink =
        localBlinkTs >= serverBlinkTs
          ? existingLocal.lastBlinkTestSession
          : serverReport.lastBlinkTestSession;
    }
  }

  return {
    ...serverReport,
    updatedAt: localIsNewerOrEqual ? existingLocal.updatedAt : serverReport.updatedAt,
    parentAuditId: existingLocal.parentAuditId ?? serverReport.parentAuditId,
    importProvenance: existingLocal.importProvenance ?? serverReport.importProvenance,
    thumbnailDataUrl: existingLocal.thumbnailDataUrl ?? serverReport.thumbnailDataUrl ?? null,
    assetsLoaded: true,
    slides: mergedSlides,
    objections: mergedObjections,
    rewrites: mergedRewrites,
    lastBlinkTestSession: mergedBlink,
  };
}

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface RecoveryRetrySchedulerTimers {
  setTimeoutFn?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeoutFn?: (handle: TimerHandle) => void;
}

/**
 * Single-owner recovery retry scheduler.
 * Guarantees at most ONE active retry timer at any time, cancels timers synchronously on
 * `dispose()` (component unmount), and uses a monotonic generation token so late async
 * completions after unmount can NEVER schedule new timers or trigger post-unmount work.
 */
export class RecoveryRetryScheduler {
  private readonly setTimeoutFn: (fn: () => void, ms: number) => TimerHandle;
  private readonly clearTimeoutFn: (handle: TimerHandle) => void;
  private disposed = false;
  private generation = 0;
  private timerHandle: TimerHandle | null = null;

  constructor(timers?: RecoveryRetrySchedulerTimers) {
    this.setTimeoutFn = timers?.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn = timers?.clearTimeoutFn ?? ((h) => clearTimeout(h));
  }

  currentGeneration(): number {
    return this.generation;
  }

  isActive(expectedGeneration?: number): boolean {
    if (this.disposed) return false;
    if (expectedGeneration !== undefined && expectedGeneration !== this.generation) {
      return false;
    }
    return true;
  }

  hasScheduledRetry(): boolean {
    return this.timerHandle !== null;
  }

  schedule(delayMs: number, task: () => void, expectedGeneration?: number): boolean {
    if (!this.isActive(expectedGeneration)) {
      return false;
    }
    if (this.timerHandle !== null) {
      // Single-owner guarantee: never stack duplicate timers on repeated focus/online events
      return false;
    }
    const gen = this.generation;
    this.timerHandle = this.setTimeoutFn(() => {
      this.timerHandle = null;
      if (!this.isActive(gen)) return;
      task();
    }, delayMs);
    return true;
  }

  cancelPending(): void {
    if (this.timerHandle !== null) {
      this.clearTimeoutFn(this.timerHandle);
      this.timerHandle = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.cancelPending();
  }
}
