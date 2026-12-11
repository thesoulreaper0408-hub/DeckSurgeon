import { allowance, paidLimits, type PaidAction, type PaidGrant } from './paidPlan.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import {
  isUsableCompleteAuditReport,
  validateCompleteAuditReport,
} from './reportValidation.ts';

export const DEFAULT_MAX_QUOTA_CLIENTS = 10_000;
export const DEFAULT_RESERVATION_TTL_MS = 120_000;
export const DEFAULT_USAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const DEFAULT_OPERATION_TTL_MS = 15 * 60 * 1000; // 15 minutes (running / unclaimed ready / aborted)
export const DEFAULT_COMMITTED_REPORT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (paid unacknowledged reports)
export const DEFAULT_COMMITTED_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (acknowledged tombstones)
export const DEFAULT_LOCK_BUSY_TIMEOUT_MS = 15_000;
// Retained for backwards-compatible imports
export const DEFAULT_LOCK_LEASE_MS = 10_000;
export const DEFAULT_LOCK_HARD_GRACE_MS = 5_000;

const envFileSourceMap = new WeakMap<
  NodeJS.ProcessEnv,
  Map<string, { dir: string; value: string }>
>();

/**
 * Shared `.env` + `.env.local` loader used by BOTH `server.ts` and
 * `scripts/repair-quota-ledger.mjs` (D9).
 *
 * Precedence (highest to lowest):
 * 1. Already-defined keys in `targetEnv` (explicit shell / process environment).
 * 2. `<projectRoot>/.env.local`.
 * 3. `<projectRoot>/.env`.
 *
 * Tracks the config root directory of env-file-populated keys so relative paths like
 * `DECKSURGEON_QUOTA_STORE_PATH=./data/ledger.json` resolve identically from `<projectRoot>`
 * regardless of the caller's working directory.
 */
export function loadProjectEnv(
  rootDirs: string | string[],
  targetEnv: NodeJS.ProcessEnv = process.env
): void {
  const dirs = Array.isArray(rootDirs) ? rootDirs : [rootDirs];
  const uniqueDirs: string[] = [];
  for (const dir of dirs) {
    if (typeof dir !== 'string' || dir.trim().length === 0) continue;
    const resolved = path.resolve(dir);
    if (!uniqueDirs.includes(resolved)) {
      uniqueDirs.push(resolved);
    }
  }

  const preexistingKeys = new Set(
    Object.keys(targetEnv).filter((key) => targetEnv[key] !== undefined)
  );
  let sourceMap = envFileSourceMap.get(targetEnv);
  if (!sourceMap) {
    sourceMap = new Map<string, { dir: string; value: string }>();
    envFileSourceMap.set(targetEnv, sourceMap);
  }

  for (const dir of uniqueDirs) {
    for (const fileName of ['.env', '.env.local']) {
      const envPath = path.join(dir, fileName);
      if (!fs.existsSync(envPath)) continue;
      try {
        const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        for (const [key, value] of Object.entries(parsed)) {
          if (!preexistingKeys.has(key)) {
            targetEnv[key] = value;
            sourceMap.set(key, { dir, value });
          }
        }
      } catch {
        // Ignore unreadable optional env files
      }
    }
  }
}

/**
 * Single shared resolver for the default quota ledger path used by BOTH `server.ts`
 * and `scripts/repair-quota-ledger.mjs` (D9).
 *
 * - If `DECKSURGEON_QUOTA_STORE_PATH` was loaded from `<projectRoot>/.env` or `.env.local`,
 *   relative paths are resolved against `<projectRoot>` so server and CLI always target the
 *   exact same database regardless of `process.cwd()`.
 * - If `DECKSURGEON_QUOTA_STORE_PATH` was passed explicitly in shell `env`, relative paths
 *   resolve against `options.cwd ?? process.cwd()`.
 */
export function resolveDefaultQuotaLedgerPath(
  env: NodeJS.ProcessEnv = process.env,
  options?: { cwd?: string }
): string {
  const configured = env.DECKSURGEON_QUOTA_STORE_PATH?.trim();
  if (configured) {
    const source = envFileSourceMap.get(env)?.get('DECKSURGEON_QUOTA_STORE_PATH');
    if (source && source.value.trim() === configured) {
      return path.resolve(source.dir, configured);
    }
    return path.resolve(options?.cwd ?? process.cwd(), configured);
  }
  return path.join(os.tmpdir(), 'decksurgeon-quota-ledger.json');
}

/**
 * Shared startup configuration helper invoked by BOTH `server.ts` and
 * `scripts/repair-quota-ledger.mjs` so both processes share one config root,
 * one precedence order, and one relative-path base.
 */
export function loadProjectQuotaConfig(
  projectRoot: string,
  options?: {
    explicitLedgerPath?: string;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
  }
): string {
  const targetEnv = options?.env ?? process.env;
  const resolvedProjectRoot = path.resolve(projectRoot);
  loadProjectEnv(resolvedProjectRoot, targetEnv);
  const explicit = options?.explicitLedgerPath?.trim();
  if (explicit) {
    return path.resolve(options?.cwd ?? process.cwd(), explicit);
  }
  return resolveDefaultQuotaLedgerPath(targetEnv, { cwd: resolvedProjectRoot });
}

export class QuotaPersistenceError extends Error {
  readonly code = 'QUOTA_PERSISTENCE_ERROR';
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'QuotaPersistenceError';
  }
}

export interface UsageEntry {
  used: number;
  updatedAt: number;
}

export type OperationLifecycleState = 'running' | 'ready' | 'committed' | 'aborted';

export interface OperationLedgerEntry {
  state: OperationLifecycleState;
  model?: string;
  reportFile?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  gated: boolean;
}

export interface QuotaReservationResult {
  allowed: boolean;
  used: number;
  reserved: number;
}

export interface QuotaUsageSnapshot {
  used: number;
  reserved: number;
}

export interface BeginOperationResult {
  status: 'running' | 'in_progress' | 'ready' | 'committed' | 'aborted' | 'limit_reached';
  allowed: boolean;
  used: number;
  reserved: number;
  report?: unknown;
  model?: string;
}

export interface MarkReadyResult {
  status: 'ready' | 'committed' | 'aborted';
  used: number;
}

export interface ClaimOperationResult {
  status: 'committed' | 'aborted' | 'running' | 'not_found';
  used: number;
  alreadyCommitted: boolean;
  report?: unknown;
  model?: string;
}

export interface CancelOperationResult {
  aborted: boolean;
  alreadyCommitted: boolean;
  used: number;
  report?: unknown;
  model?: string;
}

export interface RecoverableOperationSummary {
  operationId: string;
  state: 'running' | 'ready' | 'committed';
  model?: string;
  assetTitle?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  gated: boolean;
  hasReport: boolean;
}

export interface RepairOperationCandidate {
  clientId: string;
  operationId: string;
  state: OperationLifecycleState;
  model: string | null;
  reportFile: string | null;
  assetTitle: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  gated: boolean;
  reason?: string;
}

export interface FaultyMigrationInventory {
  ledgerPath: string;
  dbPath: string;
  opsDir: string;
  legacyLedgerPresent: boolean;
  sqlitePresent: boolean;
  identityMismatch: boolean;
  restorable: RepairOperationCandidate[];
  alreadyPresent: RepairOperationCandidate[];
  skippedAborted: RepairOperationCandidate[];
  missingPayloads: RepairOperationCandidate[];
  conflicts: Array<{
    clientId?: string;
    operationId?: string;
    reason: string;
  }>;
  orphanFiles: string[];
}

export interface FaultyMigrationRepairResult {
  inventoryBefore: FaultyMigrationInventory;
  restoredCount: number;
  restoredOperations: Array<{ clientId: string; operationId: string; state: OperationLifecycleState }>;
  skippedCount: number;
  usageModified: false;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function sanitizeSafeFileToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; errcode?: unknown; message?: unknown };
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    e.errcode === 5 ||
    e.errcode === 6 ||
    e.code === 'ERR_SQLITE_ERROR' &&
      (msg.includes('database is locked') || msg.includes('database table is locked') || msg.includes('busy'))
  );
}

function expectedOpReportFileName(clientId: string, operationId: string): string {
  return `op_${sanitizeSafeFileToken(`${clientId}:${operationId}`)}.json`;
}

function resolveConfinedOpFile(opsDir: string, reportFile: string): string | null {
  const base = path.basename(reportFile);
  if (base !== reportFile || !/^op_[0-9a-f]{32}\.json$/i.test(base)) {
    return null;
  }
  const resolvedBase = path.resolve(opsDir);
  const resolvedTarget = path.resolve(resolvedBase, base);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

function extractAssetTitle(report: unknown): string | null {
  if (!isPlainRecord(report)) return null;
  if (typeof report.assetTitle === 'string' && report.assetTitle.trim().length > 0) {
    return report.assetTitle.trim().slice(0, 160);
  }
  return null;
}

/**
 * Canonical server-side validator for persisted audit report JSON files (D7).
 * Delegates directly to the single shared deep `AuditReport` validator used by client
 * recovery (`operationRecovery.ts` / `App.tsx`) so SQLite NEVER commits, migrates,
 * inventories as valid, or replays any report payload that the client would reject.
 */
export function isUsablePersistedReportPayload(
  val: unknown
): val is Record<string, unknown> {
  return isUsableCompleteAuditReport(val);
}

function isValidOpPayloadOnDisk(opsDir: string, reportFile: string): boolean {
  const fullPath = resolveConfinedOpFile(opsDir, reportFile);
  if (!fullPath || !fs.existsSync(fullPath)) return false;
  try {
    const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as unknown;
    return isUsablePersistedReportPayload(payload);
  } catch {
    return false;
  }
}

interface ParsedLegacyLedger {
  secretHex: string;
  usage: Array<{ clientId: string; used: number; updatedAt: number }>;
  reservations: Array<{ clientId: string; operationId: string; expiresAt: number }>;
  operations: Array<{
    clientId: string;
    operationId: string;
    state: OperationLifecycleState;
    model: string | null;
    reportFile: string | null;
    hadReportFileRef: boolean;
    assetTitle: string | null;
    createdAt: number;
    updatedAt: number;
    expiresAt: number;
    gated: boolean;
    payloadMissing: boolean;
    reportFileConflict: boolean;
  }>;
}

const ALLOWED_LEGACY_TOP_LEVEL_KEYS = new Set([
  'version',
  'secretHex',
  'usage',
  'reservations',
  'operations',
  'updatedAt',
]);

function parseStrictLegacyLedger(
  raw: string,
  opsDir: string,
  nowMs: number,
  options: {
    usageTtlMs: number;
    committedReportTtlMs: number;
    committedTombstoneTtlMs: number;
  }
): ParsedLegacyLedger {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new QuotaPersistenceError(
      `Malformed legacy quota ledger JSON: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }

  if (!isPlainRecord(parsed)) {
    throw new QuotaPersistenceError('Invalid legacy quota ledger: top-level value must be a JSON object.');
  }

  // D5: Reject unrecognized JSON shapes containing unexpected top-level keys
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_LEGACY_TOP_LEVEL_KEYS.has(key)) {
      throw new QuotaPersistenceError(
        `Invalid legacy quota ledger: unrecognized top-level field "${key}".`
      );
    }
  }

  if (parsed.version !== undefined) {
    if (
      typeof parsed.version !== 'number' ||
      !Number.isInteger(parsed.version) ||
      (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3)
    ) {
      throw new QuotaPersistenceError(
        `Unsupported legacy quota ledger version "${String(parsed.version)}".`
      );
    }
  }

  // D5: Allow and strictly validate optional top-level updatedAt emitted by real historical v2/v3 ledgers
  if (parsed.updatedAt !== undefined) {
    const validIsoString =
      typeof parsed.updatedAt === 'string' &&
      parsed.updatedAt.trim().length > 0 &&
      Number.isFinite(Date.parse(parsed.updatedAt));
    const validEpochNumber =
      typeof parsed.updatedAt === 'number' &&
      Number.isFinite(parsed.updatedAt) &&
      parsed.updatedAt >= 0;
    if (!validIsoString && !validEpochNumber) {
      throw new QuotaPersistenceError(
        `Invalid legacy quota ledger: top-level updatedAt "${String(parsed.updatedAt)}" must be an ISO timestamp string or non-negative number.`
      );
    }
  }

  // D5: Require a valid 64-char hex signing identity on every legacy ledger
  if (typeof parsed.secretHex !== 'string' || !/^[0-9a-f]{64}$/i.test(parsed.secretHex)) {
    throw new QuotaPersistenceError(
      'Invalid legacy quota ledger: secretHex is required and must be a 64-char hex string.'
    );
  }
  const secretHex = parsed.secretHex;

  // D5: Require a valid usage object on every legacy ledger (never default missing usage to 0)
  if (!isPlainRecord(parsed.usage)) {
    throw new QuotaPersistenceError(
      'Invalid legacy quota ledger: usage object is required.'
    );
  }

  // D5: v2 and v3 ledgers MUST include both `reservations` and `operations` objects (reject stripped ledgers)
  const legacyVersion = typeof parsed.version === 'number' ? parsed.version : 1;
  if (legacyVersion >= 2) {
    if (!isPlainRecord(parsed.reservations)) {
      throw new QuotaPersistenceError(
        `Invalid legacy quota ledger: reservations object is required for version ${legacyVersion}.`
      );
    }
    if (!isPlainRecord(parsed.operations)) {
      throw new QuotaPersistenceError(
        `Invalid legacy quota ledger: operations object is required for version ${legacyVersion}.`
      );
    }
  }

  const usage: ParsedLegacyLedger['usage'] = [];
  if (isPlainRecord(parsed.usage)) {
    for (const [cid, val] of Object.entries(parsed.usage)) {
      if (typeof cid !== 'string' || cid.trim().length < 8) {
        throw new QuotaPersistenceError(`Invalid legacy quota ledger usage clientId "${cid}".`);
      }
      let used: number;
      let updatedAt: number;
      if (typeof val === 'number') {
        if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger usage count for client "${cid}".`
          );
        }
        used = val;
        updatedAt = nowMs;
      } else if (isPlainRecord(val)) {
        if (
          typeof val.used !== 'number' ||
          !Number.isFinite(val.used) ||
          !Number.isInteger(val.used) ||
          val.used < 0
        ) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger usage.used for client "${cid}".`
          );
        }
        if (
          val.updatedAt !== undefined &&
          (typeof val.updatedAt !== 'number' || !Number.isFinite(val.updatedAt) || val.updatedAt <= 0)
        ) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger usage.updatedAt for client "${cid}".`
          );
        }
        used = val.used;
        updatedAt = typeof val.updatedAt === 'number' ? val.updatedAt : nowMs;
      } else {
        throw new QuotaPersistenceError(
          `Invalid legacy quota ledger usage record for client "${cid}".`
        );
      }
      if (used > 0 && nowMs - updatedAt <= options.usageTtlMs) {
        usage.push({ clientId: cid, used, updatedAt });
      }
    }
  }

  const reservations: ParsedLegacyLedger['reservations'] = [];
  if (parsed.reservations !== undefined) {
    if (!isPlainRecord(parsed.reservations)) {
      throw new QuotaPersistenceError('Invalid legacy quota ledger: reservations must be an object.');
    }
    for (const [cid, ops] of Object.entries(parsed.reservations)) {
      if (typeof cid !== 'string' || cid.trim().length < 8 || !isPlainRecord(ops)) {
        throw new QuotaPersistenceError(
          `Invalid legacy quota ledger reservations entry for client "${cid}".`
        );
      }
      for (const [opId, exp] of Object.entries(ops)) {
        if (typeof opId !== 'string' || opId.trim().length === 0) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger reservation operationId for client "${cid}".`
          );
        }
        if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= 0) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger reservation expiry for "${cid}:${opId}".`
          );
        }
        if (exp > nowMs) {
          reservations.push({ clientId: cid, operationId: opId, expiresAt: exp });
        }
      }
    }
  }

  const operations: ParsedLegacyLedger['operations'] = [];
  if (parsed.operations !== undefined) {
    if (!isPlainRecord(parsed.operations)) {
      throw new QuotaPersistenceError('Invalid legacy quota ledger: operations must be an object.');
    }
    const validStates = new Set<OperationLifecycleState>(['running', 'ready', 'committed', 'aborted']);
    for (const [cid, ops] of Object.entries(parsed.operations)) {
      if (typeof cid !== 'string' || cid.trim().length < 8 || !isPlainRecord(ops)) {
        throw new QuotaPersistenceError(
          `Invalid legacy quota ledger operations map for client "${cid}".`
        );
      }
      for (const [opId, entry] of Object.entries(ops)) {
        if (typeof opId !== 'string' || opId.trim().length === 0 || !isPlainRecord(entry)) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation record "${cid}:${opId}".`
          );
        }
        const state = entry.state as OperationLifecycleState;
        if (typeof state !== 'string' || !validStates.has(state)) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation state "${String(entry.state)}" for "${cid}:${opId}".`
          );
        }
        if (
          typeof entry.createdAt !== 'number' ||
          !Number.isFinite(entry.createdAt) ||
          entry.createdAt < 0 ||
          typeof entry.updatedAt !== 'number' ||
          !Number.isFinite(entry.updatedAt) ||
          entry.updatedAt < 0 ||
          typeof entry.expiresAt !== 'number' ||
          !Number.isFinite(entry.expiresAt) ||
          entry.expiresAt < 0
        ) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation timestamps for "${cid}:${opId}".`
          );
        }
        if (typeof entry.gated !== 'boolean' && entry.gated !== 0 && entry.gated !== 1) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation gated flag for "${cid}:${opId}".`
          );
        }
        if (entry.model !== undefined && entry.model !== null && typeof entry.model !== 'string') {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation model for "${cid}:${opId}".`
          );
        }
        if (
          entry.reportFile !== undefined &&
          entry.reportFile !== null &&
          typeof entry.reportFile !== 'string'
        ) {
          throw new QuotaPersistenceError(
            `Invalid legacy quota ledger operation reportFile for "${cid}:${opId}".`
          );
        }

        const expectedFile = expectedOpReportFileName(cid, opId);
        let validatedReportFile: string | null = null;
        let assetTitle: string | null = null;
        let payloadMissing = false;
        let reportFileConflict = false;
        const hadReportFileRef =
          typeof entry.reportFile === 'string' && entry.reportFile.length > 0;

        if (hadReportFileRef) {
          const rawFile = entry.reportFile as string;
          const base = path.basename(rawFile);
          if (base !== expectedFile || base !== rawFile) {
            reportFileConflict = true;
          } else {
            const fullPath = resolveConfinedOpFile(opsDir, base);
            if (!fullPath || !fs.existsSync(fullPath)) {
              payloadMissing = true;
            } else {
              try {
                const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as unknown;
                if (!isUsablePersistedReportPayload(payload)) {
                  payloadMissing = true;
                } else {
                  validatedReportFile = base;
                  assetTitle = extractAssetTitle(payload);
                }
              } catch {
                payloadMissing = true;
              }
            }
          }
        } else if (state === 'ready') {
          payloadMissing = true;
        }

        let effectiveExpiresAt = entry.expiresAt;
        if (state === 'committed') {
          effectiveExpiresAt = validatedReportFile
            ? Math.max(entry.expiresAt, entry.updatedAt + options.committedReportTtlMs)
            : Math.max(entry.expiresAt, entry.updatedAt + options.committedTombstoneTtlMs);
        }

        operations.push({
          clientId: cid,
          operationId: opId,
          state,
          model: typeof entry.model === 'string' ? entry.model : null,
          reportFile: validatedReportFile,
          hadReportFileRef,
          assetTitle,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          expiresAt: effectiveExpiresAt,
          gated: Boolean(entry.gated),
          payloadMissing,
          reportFileConflict,
        });
      }
    }
  }

  return { secretHex, usage, reservations, operations };
}

interface SqliteUsageRow {
  used: number;
  updated_at: number;
}

interface SqliteOperationRow {
  state: OperationLifecycleState;
  model: string | null;
  report_file: string | null;
  asset_title?: string | null;
  created_at: number;
  updated_at: number;
  expires_at: number;
  gated: number;
}

/**
 * Cross-process durable transactional quota & operation ledger backed by Node's
 * built-in SQLite (`node:sqlite`, WAL + `synchronous = FULL` + `BEGIN IMMEDIATE`).
 *
 * Locking is enforced by the OS kernel (`fcntl` byte-range locks bound to the open
 * SQLite file descriptor):
 * - A paused or slow live writer NEVER loses its exclusive transaction lock to another worker.
 * - A crashed or SIGKILL'd process immediately releases its kernel lock and SQLite rolls back
 *   any uncommitted WAL transaction atomically.
 * - Zero check-then-act lockfile races or stale ledger overwrites are possible.
 */
export class DurableQuotaStore {
  private readonly ledgerPath: string;
  private readonly dbPath: string;
  private readonly opsDir: string;
  private readonly maxClients: number;
  private readonly reservationTtlMs: number;
  private readonly usageTtlMs: number;
  private readonly operationTtlMs: number;
  private readonly committedReportTtlMs: number;
  private readonly committedTombstoneTtlMs: number;
  private readonly busyTimeoutMs: number;
  private readonly nowFn: () => number;
  private db: DatabaseSync | null = null;
  private schemaReady = false;
  private cachedSecretHex: string | null = null;

  constructor(
    ledgerPath: string,
    options?: {
      maxClients?: number;
      reservationTtlMs?: number;
      usageTtlMs?: number;
      operationTtlMs?: number;
      readyOpTtlMs?: number;
      committedReportTtlMs?: number;
      committedTombstoneTtlMs?: number;
      busyTimeoutMs?: number;
      lockLeaseMs?: number;
      lockHardGraceMs?: number;
      nowFn?: () => number;
    }
  ) {
    this.ledgerPath = ledgerPath;
    this.dbPath = ledgerPath.endsWith('.sqlite') ? ledgerPath : `${ledgerPath}.sqlite`;
    this.opsDir = `${ledgerPath}.ops`;
    this.maxClients = options?.maxClients ?? DEFAULT_MAX_QUOTA_CLIENTS;
    this.reservationTtlMs = options?.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
    this.usageTtlMs = options?.usageTtlMs ?? DEFAULT_USAGE_TTL_MS;
    this.operationTtlMs = options?.readyOpTtlMs ?? options?.operationTtlMs ?? DEFAULT_OPERATION_TTL_MS;
    this.committedReportTtlMs =
      options?.committedReportTtlMs ?? DEFAULT_COMMITTED_REPORT_TTL_MS;
    this.committedTombstoneTtlMs =
      options?.committedTombstoneTtlMs ?? DEFAULT_COMMITTED_TOMBSTONE_TTL_MS;
    this.busyTimeoutMs = options?.busyTimeoutMs ?? DEFAULT_LOCK_BUSY_TIMEOUT_MS;
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  getCommittedReportRetentionDays(): number {
    return Math.max(1, Math.round(this.committedReportTtlMs / (24 * 60 * 60 * 1000)));
  }

  getPath(): string {
    return this.ledgerPath;
  }

  getDatabasePath(): string {
    return this.dbPath;
  }

  getLockPath(): string {
    return `${this.dbPath}-wal`;
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors
      }
      this.db = null;
      this.schemaReady = false;
    }
  }

  private ensureDbHandle(): DatabaseSync {
    if (this.db && this.schemaReady) {
      return this.db;
    }

    const dir = path.dirname(this.dbPath);
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      throw new QuotaPersistenceError(
        `Unable to prepare quota ledger directory "${dir}": ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }

    try {
      if (!this.db) {
        this.db = new DatabaseSync(this.dbPath);
        this.db.exec(`PRAGMA busy_timeout = ${Math.max(100, Math.floor(this.busyTimeoutMs))};`);
        this.db.exec('PRAGMA journal_mode = WAL;');
        this.db.exec('PRAGMA synchronous = FULL;');
      }

      if (!this.schemaReady) {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS paid_attempts (
            period TEXT NOT NULL, kind TEXT NOT NULL, operation TEXT NOT NULL,
            attempt INTEGER NOT NULL, micro_usd INTEGER NOT NULL,
            PRIMARY KEY(period, kind, operation, attempt)
          );
          CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS usage (
            client_id TEXT PRIMARY KEY,
            used INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS reservations (
            client_id TEXT NOT NULL,
            operation_id TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            PRIMARY KEY (client_id, operation_id)
          );
          CREATE TABLE IF NOT EXISTS operations (
            client_id TEXT NOT NULL,
            operation_id TEXT NOT NULL,
            state TEXT NOT NULL,
            model TEXT,
            report_file TEXT,
            asset_title TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            gated INTEGER NOT NULL DEFAULT 0,
            acknowledged_at INTEGER,
            PRIMARY KEY (client_id, operation_id)
          );
        `);
        // Upgrade older SQLite installations that lacked optional columns
        const cols = this.db.prepare('PRAGMA table_info(operations)').all() as Array<{ name?: string }>;
        if (!cols.some((c) => c.name === 'asset_title')) {
          this.db.exec('ALTER TABLE operations ADD COLUMN asset_title TEXT;');
        }
        if (!cols.some((c) => c.name === 'acknowledged_at')) {
          this.db.exec('ALTER TABLE operations ADD COLUMN acknowledged_at INTEGER;');
        }
        this.schemaReady = true;
      }

      return this.db;
    } catch (err) {
      if (isSqliteBusyError(err)) {
        throw err;
      }
      this.close();
      throw new QuotaPersistenceError(
        `Unable to open quota SQLite ledger "${this.dbPath}": ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }
  }

  /**
   * Executes a synchronous callback inside an OS-kernel-locked `BEGIN IMMEDIATE` transaction.
   * Retries transient `SQLITE_BUSY` errors up to `busyTimeoutMs` without ever stealing a live
   * writer's lock.
   */
  private async withTransaction<T>(fn: (db: DatabaseSync, nowMs: number) => T): Promise<T> {
    const deadline = Date.now() + this.busyTimeoutMs;
    let attempt = 0;

    while (true) {
      let db: DatabaseSync;
      try {
        db = this.ensureDbHandle();
      } catch (err) {
        if (isSqliteBusyError(err) && Date.now() < deadline) {
          attempt++;
          await sleepMs(Math.min(40, 4 + attempt * 3) + Math.floor(Math.random() * 8));
          continue;
        }
        if (err instanceof QuotaPersistenceError) throw err;
        throw new QuotaPersistenceError(
          `Quota ledger busy or unavailable on "${this.dbPath}": ${err instanceof Error ? err.message : String(err)}`,
          { cause: err }
        );
      }

      let inTx = false;
      try {
        db.exec('BEGIN IMMEDIATE;');
        inTx = true;
        const nowMs = this.nowFn();
        this.ensureSecretAndMigrateLegacyUnlocked(db, nowMs);
        this.pruneExpiredUnlocked(db, nowMs);
        const result = fn(db, nowMs);
        db.exec('COMMIT;');
        inTx = false;
        return result;
      } catch (err) {
        if (inTx) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // Ignore rollback errors after failure
          }
        }
        if (isSqliteBusyError(err) && Date.now() < deadline) {
          attempt++;
          await sleepMs(Math.min(40, 4 + attempt * 3) + Math.floor(Math.random() * 8));
          continue;
        }
        if (err instanceof QuotaPersistenceError) throw err;
        throw new QuotaPersistenceError(
          `Quota ledger transaction failed on "${this.dbPath}": ${err instanceof Error ? err.message : String(err)}`,
          { cause: err }
        );
      }
    }
  }

  private paidPeriod(g: PaidGrant) {
    return JSON.stringify([g.plan, g.account, g.start]);
  }

  async paidUsage(g: PaidGrant, kind: PaidAction) {
    return this.withTransaction(db => Number(db.prepare(
      'SELECT count(*) AS used FROM paid_attempts WHERE period=? AND kind=? AND attempt=1'
    ).get(this.paidPeriod(g), kind)?.used));
  }

  // Reserve provider spend BEFORE dispatch, across processes. Missing usage or
  // an interrupted request retains its full reservation. A replay cannot dispatch again.
  async reservePaidAttempt(g: PaidGrant, kind: PaidAction, op: string, attempt: 1 | 2) {
    return this.withTransaction((db, now) => {
      if (now < g.start || now >= g.end) return 'expired';
      const period = this.paidPeriod(g);
      const limits = paidLimits[kind];
      const reserve = Math.ceil(limits.input * 1.5 + limits.output * 7.5);
      const prev = db.prepare('SELECT max(attempt) AS last FROM paid_attempts WHERE period=? AND kind=? AND operation=?')
        .get(period, kind, op);
      if (Number(prev?.last ?? 0) !== attempt - 1) return 'duplicate';
      const used = db.prepare('SELECT count(*) AS n FROM paid_attempts WHERE period=? AND kind=? AND attempt=1')
        .get(period, kind);
      if (attempt === 1 && Number(used?.n) >= allowance(g)) return 'limit';
      const cost = db.prepare('SELECT coalesce(sum(micro_usd),0) AS total FROM paid_attempts WHERE period=?').get(period);
      if (Number(cost?.total) + reserve > 13_000_000) return 'budget';
      db.prepare('INSERT INTO paid_attempts VALUES(?,?,?,?,?)').run(period, kind, op, attempt, reserve);
      return 'ok';
    });
  }

  async recordPaidUsage(g: PaidGrant, kind: PaidAction, op: string, attempt: number, input: number, output: number) {
    if (![input, output].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    await this.withTransaction(db => {
      db.prepare('UPDATE paid_attempts SET micro_usd=? WHERE period=? AND kind=? AND operation=? AND attempt=?')
        .run(Math.ceil(input * 1.5 + output * 7.5), this.paidPeriod(g), kind, op, attempt);
    });
  }

  private ensureSecretAndMigrateLegacyUnlocked(db: DatabaseSync, nowMs: number): string {
    const row = db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get('secret_hex') as { value?: unknown } | undefined;

    if (row !== undefined) {
      if (typeof row.value === 'string' && /^[0-9a-f]{64}$/i.test(row.value)) {
        this.cachedSecretHex = row.value;
        return row.value;
      }
      // D5: NEVER silently overwrite a damaged/corrupt signing secret in an existing SQLite DB
      throw new QuotaPersistenceError(
        `Existing SQLite quota ledger "${this.dbPath}" has a damaged or invalid meta.secret_hex signing identity.`
      );
    }

    // D5: If the SQLite DB already has accounting rows but is missing meta.secret_hex, fail closed
    const existingRows = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM usage) +
          (SELECT COUNT(*) FROM operations) +
          (SELECT COUNT(*) FROM reservations) +
          (SELECT COUNT(*) FROM meta) AS total`
      )
      .get() as { total?: number } | undefined;
    if ((existingRows?.total ?? 0) > 0) {
      throw new QuotaPersistenceError(
        `Existing SQLite quota ledger "${this.dbPath}" contains accounting rows but is missing meta.secret_hex.`
      );
    }

    // One-time atomic migration from any pre-existing legacy JSON ledger at `this.ledgerPath`.
    // Malformed, incomplete, or payload-missing paid legacy ledgers MUST fail closed
    // (throwing QuotaPersistenceError) so the enclosing SQLite transaction rolls back
    // cleanly before writing `secret_hex`.
    let migratedSecret: string | null = null;
    if (this.ledgerPath !== this.dbPath && fs.existsSync(this.ledgerPath)) {
      let raw: string;
      try {
        raw = fs.readFileSync(this.ledgerPath, 'utf8');
      } catch (err) {
        throw new QuotaPersistenceError(
          `Unable to read legacy quota ledger "${this.ledgerPath}": ${err instanceof Error ? err.message : String(err)}`,
          { cause: err }
        );
      }

      const legacy = parseStrictLegacyLedger(raw, this.opsDir, nowMs, {
        usageTtlMs: this.usageTtlMs,
        committedReportTtlMs: this.committedReportTtlMs,
        committedTombstoneTtlMs: this.committedTombstoneTtlMs,
      });

      migratedSecret = legacy.secretHex;

      if (legacy.usage.length > 0) {
        const insertUsage = db.prepare(
          'INSERT OR IGNORE INTO usage (client_id, used, updated_at) VALUES (?, ?, ?)'
        );
        for (const u of legacy.usage) {
          insertUsage.run(u.clientId, u.used, u.updatedAt);
        }
      }

      if (legacy.reservations.length > 0) {
        const insertRes = db.prepare(
          'INSERT OR IGNORE INTO reservations (client_id, operation_id, expires_at) VALUES (?, ?, ?)'
        );
        for (const r of legacy.reservations) {
          insertRes.run(r.clientId, r.operationId, r.expiresAt);
        }
      }

      if (legacy.operations.length > 0) {
        const insertOp = db.prepare(
          `INSERT OR IGNORE INTO operations
            (client_id, operation_id, state, model, report_file, asset_title, created_at, updated_at, expires_at, gated, acknowledged_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const op of legacy.operations) {
          if (op.reportFileConflict) {
            throw new QuotaPersistenceError(
              `Legacy quota ledger operation "${op.clientId}:${op.operationId}" references an unexpected report file.`
            );
          }
          // D7: NEVER silently turn a paid committed op whose reportFile vanished on disk into a
          // null-body acknowledged tombstone during migration — fail closed instead!
          if (op.state === 'committed' && op.payloadMissing) {
            throw new QuotaPersistenceError(
              `Legacy quota ledger committed operation "${op.clientId}:${op.operationId}" references a missing or unreadable report payload file.`
            );
          }
          // Skip stale expired non-committed entries, or ready entries whose payload vanished
          if (op.state !== 'committed' && op.expiresAt <= nowMs) {
            continue;
          }
          if (op.state === 'ready' && !op.reportFile) {
            continue;
          }
          const acknowledgedAt =
            op.state === 'committed' && !op.hadReportFileRef && !op.reportFile
              ? op.updatedAt
              : null;
          insertOp.run(
            op.clientId,
            op.operationId,
            op.state,
            op.model,
            op.reportFile,
            op.assetTitle,
            op.createdAt,
            op.updatedAt,
            op.expiresAt,
            op.gated ? 1 : 0,
            acknowledgedAt
          );
        }
      }
    }

    const secretHex = migratedSecret ?? this.cachedSecretHex ?? crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('secret_hex', secretHex);
    this.cachedSecretHex = secretHex;
    return secretHex;
  }

  private pruneExpiredUnlocked(db: DatabaseSync, nowMs: number): void {
    // 1. Prune ONLY explicitly TTL-expired usage rows (NEVER evict live unexpired clients)
    const usageCutoff = nowMs - this.usageTtlMs;
    db.prepare('DELETE FROM usage WHERE updated_at < ?').run(usageCutoff);

    // 2. Prune expired reservations (15m / reservationTtlMs window)
    db.prepare('DELETE FROM reservations WHERE expires_at <= ?').run(nowMs);

    // 3. Prune expired operations using SEPARATE policies:
    //    - Non-committed (`running`, `ready`, `aborted`) expire on `expires_at <= nowMs`.
    //    - Paid unacknowledged (`committed` WITH `report_file`) are retained for `committedReportTtlMs` (7 days)
    //      so advancing time past the 15-min reservation window NEVER deletes a charged report.
    //    - Acknowledged tombstones (`committed` WITHOUT `report_file`) are retained for `committedTombstoneTtlMs` (30 days).
    const nonCommittedExpired = db
      .prepare("SELECT client_id, operation_id, report_file FROM operations WHERE state != 'committed' AND expires_at <= ?")
      .all(nowMs) as Array<{ client_id: string; operation_id: string; report_file: string | null }>;
    if (nonCommittedExpired.length > 0) {
      for (const row of nonCommittedExpired) {
        if (row.report_file) {
          this.removeOpFileQuietly(row.report_file);
        }
      }
      db.prepare("DELETE FROM operations WHERE state != 'committed' AND expires_at <= ?").run(nowMs);
    }

    const committedReportCutoff = nowMs - this.committedReportTtlMs;
    const expiredCommittedWithReport = db
      .prepare(
        "SELECT client_id, operation_id, report_file FROM operations WHERE state = 'committed' AND report_file IS NOT NULL AND expires_at <= ? AND updated_at <= ?"
      )
      .all(nowMs, committedReportCutoff) as Array<{
      client_id: string;
      operation_id: string;
      report_file: string | null;
    }>;
    if (expiredCommittedWithReport.length > 0) {
      for (const row of expiredCommittedWithReport) {
        if (row.report_file) {
          this.removeOpFileQuietly(row.report_file);
        }
      }
      db.prepare(
        "DELETE FROM operations WHERE state = 'committed' AND report_file IS NOT NULL AND expires_at <= ? AND updated_at <= ?"
      ).run(nowMs, committedReportCutoff);
    }

    const committedTombstoneCutoff = nowMs - this.committedTombstoneTtlMs;
    db.prepare(
      "DELETE FROM operations WHERE state = 'committed' AND report_file IS NULL AND expires_at <= ? AND updated_at <= ?"
    ).run(nowMs, committedTombstoneCutoff);
  }

  private removeOpFileQuietly(reportFile?: string | null): void {
    if (!reportFile) return;
    const full = resolveConfinedOpFile(this.opsDir, reportFile);
    if (!full) return;
    try {
      if (fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  private readOpReportFile(reportFile?: string | null): unknown | undefined {
    if (!reportFile) return undefined;
    const full = resolveConfinedOpFile(this.opsDir, reportFile);
    if (!full) return undefined;
    try {
      if (!fs.existsSync(full)) return undefined;
      const raw = fs.readFileSync(full, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      return isUsablePersistedReportPayload(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  private writeOpReportFile(
    clientId: string,
    operationId: string,
    report: unknown,
    nowMs: number
  ): string {
    const validation = validateCompleteAuditReport(report);
    if (!validation.valid) {
      throw new QuotaPersistenceError(
        `Refusing to persist invalid or incomplete audit report (${validation.reason ?? 'schema validation failed'}).`
      );
    }
    fs.mkdirSync(this.opsDir, { recursive: true });
    const fileName = `op_${sanitizeSafeFileToken(`${clientId}:${operationId}`)}.json`;
    const targetPath = path.join(this.opsDir, fileName);
    const tmpPath = `${targetPath}.${process.pid}.${nowMs}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    let fd: number | null = null;
    try {
      fd = fs.openSync(tmpPath, 'w', 0o600);
      fs.writeFileSync(fd, JSON.stringify(report), 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmpPath, targetPath);
      return fileName;
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      throw new QuotaPersistenceError(
        `Unable to persist operation report cache: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }
  }

  private getClientUsedUnlocked(db: DatabaseSync, clientId: string): number {
    const row = db
      .prepare('SELECT used, updated_at FROM usage WHERE client_id = ?')
      .get(clientId) as SqliteUsageRow | undefined;
    return row ? row.used : 0;
  }

  private getClientReservedCountUnlocked(db: DatabaseSync, clientId: string): number {
    const row = db
      .prepare('SELECT COUNT(*) AS cnt FROM reservations WHERE client_id = ?')
      .get(clientId) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  private assertClientCapacityUnlocked(db: DatabaseSync, clientId: string): void {
    const existing = db
      .prepare('SELECT 1 AS present FROM usage WHERE client_id = ?')
      .get(clientId) as { present?: number } | undefined;
    if (existing) return;

    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM usage')
      .get() as { cnt: number };
    if (Number(countRow?.cnt ?? 0) >= this.maxClients) {
      throw new QuotaPersistenceError(
        `Quota ledger reached maximum active client capacity (${this.maxClients}). Refusing to evict unexpired usage records.`
      );
    }
  }

  private incrementClientUsageUnlocked(
    db: DatabaseSync,
    clientId: string,
    nowMs: number
  ): number {
    const existing = db
      .prepare('SELECT used FROM usage WHERE client_id = ?')
      .get(clientId) as { used: number } | undefined;
    if (existing) {
      const nextUsed = existing.used + 1;
      db.prepare('UPDATE usage SET used = ?, updated_at = ? WHERE client_id = ?').run(
        nextUsed,
        nowMs,
        clientId
      );
      return nextUsed;
    }

    this.assertClientCapacityUnlocked(db, clientId);
    db.prepare('INSERT INTO usage (client_id, used, updated_at) VALUES (?, ?, ?)').run(
      clientId,
      1,
      nowMs
    );
    return 1;
  }

  /**
   * Ensures the SQLite ledger exists on disk with a durable HMAC secret shared across all workers.
   */
  async ensureInitialized(): Promise<string> {
    return this.withTransaction((db, nowMs) => {
      return this.ensureSecretAndMigrateLegacyUnlocked(db, nowMs);
    });
  }

  async getUsage(clientId: string): Promise<QuotaUsageSnapshot> {
    return this.withTransaction((db) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const reserved = this.getClientReservedCountUnlocked(db, clientId);
      return { used, reserved };
    });
  }

  async reserve(
    clientId: string,
    opId: string,
    limit: number
  ): Promise<QuotaReservationResult> {
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const reservedCount = this.getClientReservedCountUnlocked(db, clientId);

      const existingRes = db
        .prepare('SELECT expires_at FROM reservations WHERE client_id = ? AND operation_id = ?')
        .get(clientId, opId) as { expires_at: number } | undefined;

      if (existingRes) {
        db.prepare(
          'UPDATE reservations SET expires_at = ? WHERE client_id = ? AND operation_id = ?'
        ).run(nowMs + this.reservationTtlMs, clientId, opId);
        return { allowed: true, used, reserved: reservedCount };
      }

      if (used + reservedCount >= limit) {
        return { allowed: false, used, reserved: reservedCount };
      }

      this.assertClientCapacityUnlocked(db, clientId);
      db.prepare(
        'INSERT INTO reservations (client_id, operation_id, expires_at) VALUES (?, ?, ?)'
      ).run(clientId, opId, nowMs + this.reservationTtlMs);
      return { allowed: true, used, reserved: reservedCount + 1 };
    });
  }

  async release(clientId: string, opId: string): Promise<boolean> {
    return this.withTransaction((db) => {
      const info = db
        .prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?')
        .run(clientId, opId);
      return Number(info.changes ?? 0) > 0;
    });
  }

  async commit(clientId: string, opId: string): Promise<{ committed: boolean; used: number }> {
    return this.withTransaction((db, nowMs) => {
      const existingRes = db
        .prepare('SELECT 1 AS ok FROM reservations WHERE client_id = ? AND operation_id = ?')
        .get(clientId, opId) as { ok?: number } | undefined;

      if (!existingRes) {
        return { committed: false, used: this.getClientUsedUnlocked(db, clientId) };
      }

      db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
        clientId,
        opId
      );
      const nextUsed = this.incrementClientUsageUnlocked(db, clientId, nowMs);
      return { committed: true, used: nextUsed };
    });
  }

  /**
   * Begins (or idempotently resumes) an audited operation tied to `operationId`.
   *
   * CRITICAL INVARIANTS:
   * 1. Existing `operationId` state is ALWAYS resolved BEFORE checking aggregate quota
   *    capacity, so retrying a ready/committed operation at the final credit replays the
   *    existing result instead of falsely returning HTTP 402.
   * 2. If the same `operationId` is already actively `'running'`, returns `status: 'in_progress'`
   *    with `allowed: false` so a retry NEVER launches a duplicate provider invocation.
   * 3. Reserves a quota slot ONLY for genuinely new gated operations.
   */
  async beginOperation(params: {
    clientId: string;
    operationId: string;
    gated: boolean;
    limit: number;
    assetTitle?: string;
  }): Promise<BeginOperationResult> {
    const { clientId, operationId, gated, limit, assetTitle } = params;
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const reservedCount = this.getClientReservedCountUnlocked(db, clientId);

      const existing = db
        .prepare(
          'SELECT state, model, report_file, asset_title, created_at, updated_at, expires_at, gated FROM operations WHERE client_id = ? AND operation_id = ?'
        )
        .get(clientId, operationId) as SqliteOperationRow | undefined;

      if (existing) {
        if (existing.state === 'aborted') {
          return { status: 'aborted', allowed: false, used, reserved: reservedCount };
        }
        if (existing.state === 'committed') {
          const report = this.readOpReportFile(existing.report_file);
          if (existing.report_file && report === undefined) {
            throw new QuotaPersistenceError(
              `Paid operation "${operationId}" has a missing, unreadable, or invalid report payload file. Restore its matching .ops file from backup and retry this operation.`
            );
          }
          return {
            status: 'committed',
            allowed: true,
            used,
            reserved: reservedCount,
            report,
            model: existing.model ?? undefined,
          };
        }
        if (existing.state === 'ready') {
          const report = this.readOpReportFile(existing.report_file);
          if (report !== undefined) {
            return {
              status: 'ready',
              allowed: true,
              used,
              reserved: reservedCount,
              report,
              model: existing.model ?? undefined,
            };
          }
          throw new QuotaPersistenceError(
            `Ready operation "${operationId}" has a missing, unreadable, or invalid report payload file. Restore its matching .ops file from backup and retry this operation, or cancel the teardown to release it.`
          );
        }
        if (existing.state === 'running') {
          const hasActiveReservation = Boolean(
            db
              .prepare(
                'SELECT 1 AS ok FROM reservations WHERE client_id = ? AND operation_id = ?'
              )
              .get(clientId, operationId)
          );
          const runningStillFresh =
            hasActiveReservation || nowMs - existing.updated_at < this.reservationTtlMs;
          if (runningStillFresh) {
            // Do NOT launch a second concurrent provider invocation for the same operationId
            return {
              status: 'in_progress',
              allowed: false,
              used,
              reserved: reservedCount,
            };
          }
        }
      }

      if (gated) {
        const alreadyReserved = Boolean(
          db
            .prepare('SELECT 1 AS ok FROM reservations WHERE client_id = ? AND operation_id = ?')
            .get(clientId, operationId)
        );
        if (!alreadyReserved && used + reservedCount >= limit) {
          return { status: 'limit_reached', allowed: false, used, reserved: reservedCount };
        }
        this.assertClientCapacityUnlocked(db, clientId);
        db.prepare(
          'INSERT OR REPLACE INTO reservations (client_id, operation_id, expires_at) VALUES (?, ?, ?)'
        ).run(clientId, operationId, nowMs + this.reservationTtlMs);
      }

      const normalizedTitle =
        typeof assetTitle === 'string' && assetTitle.trim().length > 0
          ? assetTitle.trim().slice(0, 160)
          : (existing?.asset_title ?? null);

      db.prepare(
        `INSERT OR REPLACE INTO operations
          (client_id, operation_id, state, model, report_file, asset_title, created_at, updated_at, expires_at, gated)
         VALUES (?, ?, 'running', NULL, NULL, ?, ?, ?, ?, ?)`
      ).run(
        clientId,
        operationId,
        normalizedTitle,
        existing?.created_at ?? nowMs,
        nowMs,
        nowMs + this.operationTtlMs,
        gated ? 1 : 0
      );

      return {
        status: 'running',
        allowed: true,
        used,
        reserved: this.getClientReservedCountUnlocked(db, clientId),
      };
    });
  }

  /**
   * Transitions an operation from `'running'` to `'ready'`, storing the validated report
   * durably on disk WITHOUT incrementing `used` yet. If the operation was already aborted,
   * drops the report and ensures zero charge.
   */
  async markOperationReady(params: {
    clientId: string;
    operationId: string;
    report: unknown;
    model: string;
    assetTitle?: string;
  }): Promise<MarkReadyResult> {
    const { clientId, operationId, report, model, assetTitle } = params;
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const existing = db
        .prepare(
          'SELECT state, gated, asset_title FROM operations WHERE client_id = ? AND operation_id = ?'
        )
        .get(clientId, operationId) as
        | { state: OperationLifecycleState; gated: number; asset_title: string | null }
        | undefined;

      if (!existing || existing.state === 'aborted') {
        db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
          clientId,
          operationId
        );
        return { status: 'aborted', used };
      }

      if (existing.state === 'committed') {
        return { status: 'committed', used };
      }

      const reportFile = this.writeOpReportFile(clientId, operationId, report, nowMs);
      const resolvedTitle =
        extractAssetTitle(report) ??
        (typeof assetTitle === 'string' && assetTitle.trim().length > 0
          ? assetTitle.trim().slice(0, 160)
          : existing.asset_title);

      db.prepare(
        `UPDATE operations
         SET state = 'ready', model = ?, report_file = ?, asset_title = ?, updated_at = ?, expires_at = ?
         WHERE client_id = ? AND operation_id = ?`
      ).run(model, reportFile, resolvedTitle, nowMs, nowMs + this.operationTtlMs, clientId, operationId);

      // Keep reservation active while awaiting client's Phase 2 claim
      if (existing.gated === 1) {
        db.prepare(
          'INSERT OR REPLACE INTO reservations (client_id, operation_id, expires_at) VALUES (?, ?, ?)'
        ).run(clientId, operationId, nowMs + this.reservationTtlMs);
      }

      return { status: 'ready', used };
    });
  }

  /**
   * Phase 2 atomic claim: transitions `'ready' -> 'committed'` and charges quota exactly once.
   * Re-claiming an already `'committed'` operation is idempotent and returns the paid report
   * without charging a second credit.
   */
  async claimOperation(params: {
    clientId: string;
    operationId: string;
  }): Promise<ClaimOperationResult> {
    const { clientId, operationId } = params;
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const existing = db
        .prepare(
          'SELECT state, model, report_file, gated FROM operations WHERE client_id = ? AND operation_id = ?'
        )
        .get(clientId, operationId) as
        | {
            state: OperationLifecycleState;
            model: string | null;
            report_file: string | null;
            gated: number;
          }
        | undefined;

      if (!existing) {
        return { status: 'not_found', used, alreadyCommitted: false };
      }
      if (existing.state === 'aborted') {
        return { status: 'aborted', used, alreadyCommitted: false };
      }
      if (existing.state === 'running') {
        return { status: 'running', used, alreadyCommitted: false };
      }

      const report = this.readOpReportFile(existing.report_file);
      if (existing.state === 'committed') {
        if (existing.report_file && report === undefined) {
          throw new QuotaPersistenceError(
            `Paid operation "${operationId}" has a missing, unreadable, or invalid report payload file. Restore its matching .ops file from backup and retry this operation.`
          );
        }
        return {
          status: 'committed',
          used,
          alreadyCommitted: true,
          report,
          model: existing.model ?? undefined,
        };
      }

      // state === 'ready'
      if (report === undefined) {
        // Damaged or missing ready payload: block billing and preserve operation ID & repair path
        throw new QuotaPersistenceError(
          `Ready operation "${operationId}" has a missing, unreadable, or invalid report payload file. Restore its matching .ops file from backup and retry this operation, or cancel the teardown to release it.`
        );
      }

      let nextUsed = used;
      if (existing.gated === 1) {
        db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
          clientId,
          operationId
        );
        nextUsed = this.incrementClientUsageUnlocked(db, clientId, nowMs);
      }

      db.prepare(
        `UPDATE operations
         SET state = 'committed', updated_at = ?, expires_at = ?
         WHERE client_id = ? AND operation_id = ?`
      ).run(nowMs, nowMs + this.committedReportTtlMs, clientId, operationId);

      return {
        status: 'committed',
        used: nextUsed,
        alreadyCommitted: false,
        report,
        model: existing.model ?? undefined,
      };
    });
  }

  /**
   * Single-phase commit for direct non-two-phase API callers (e.g. CLI receipt scripts).
   */
  async commitSinglePhaseOperation(params: {
    clientId: string;
    operationId: string;
    report: unknown;
    model: string;
    assetTitle?: string;
  }): Promise<{ status: 'committed' | 'aborted'; used: number; alreadyCommitted: boolean }> {
    const { clientId, operationId, report, model, assetTitle } = params;
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const existing = db
        .prepare(
          'SELECT state, created_at, gated, asset_title FROM operations WHERE client_id = ? AND operation_id = ?'
        )
        .get(clientId, operationId) as
        | { state: OperationLifecycleState; created_at: number; gated: number; asset_title: string | null }
        | undefined;

      if (existing?.state === 'aborted') {
        db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
          clientId,
          operationId
        );
        return { status: 'aborted', used, alreadyCommitted: false };
      }

      if (existing?.state === 'committed') {
        return { status: 'committed', used, alreadyCommitted: true };
      }

      const reportFile = this.writeOpReportFile(clientId, operationId, report, nowMs);
      const gated = existing?.gated === 1;
      let nextUsed = used;
      if (gated) {
        db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
          clientId,
          operationId
        );
        nextUsed = this.incrementClientUsageUnlocked(db, clientId, nowMs);
      }

      const resolvedTitle =
        extractAssetTitle(report) ??
        (typeof assetTitle === 'string' && assetTitle.trim().length > 0
          ? assetTitle.trim().slice(0, 160)
          : (existing?.asset_title ?? null));

      db.prepare(
        `INSERT OR REPLACE INTO operations
          (client_id, operation_id, state, model, report_file, asset_title, created_at, updated_at, expires_at, gated)
         VALUES (?, ?, 'committed', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        clientId,
        operationId,
        model,
        reportFile,
        resolvedTitle,
        existing?.created_at ?? nowMs,
        nowMs,
        nowMs + this.committedReportTtlMs,
        gated ? 1 : 0
      );
      return { status: 'committed', used: nextUsed, alreadyCommitted: false };
    });
  }

  /**
   * Atomically cancels an operation if it has NOT yet been committed.
   * If already committed, refuses to lie about aborting and returns the paid report for recovery.
   */
  async cancelOperation(params: {
    clientId: string;
    operationId: string;
  }): Promise<CancelOperationResult> {
    const { clientId, operationId } = params;
    return this.withTransaction((db, nowMs) => {
      const used = this.getClientUsedUnlocked(db, clientId);
      const existing = db
        .prepare(
          'SELECT state, model, report_file, created_at, gated FROM operations WHERE client_id = ? AND operation_id = ?'
        )
        .get(clientId, operationId) as
        | {
            state: OperationLifecycleState;
            model: string | null;
            report_file: string | null;
            created_at: number;
            gated: number;
          }
        | undefined;

      if (existing?.state === 'committed') {
        const report = this.readOpReportFile(existing.report_file);
        if (existing.report_file && report === undefined) {
          throw new QuotaPersistenceError(
            `Paid operation "${operationId}" has a missing, unreadable, or invalid report payload file. Restore its matching .ops file from backup and retry this operation.`
          );
        }
        return {
          aborted: false,
          alreadyCommitted: true,
          used,
          report,
          model: existing.model ?? undefined,
        };
      }

      db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
        clientId,
        operationId
      );
      if (existing?.report_file) {
        this.removeOpFileQuietly(existing.report_file);
      }

      db.prepare(
        `INSERT OR REPLACE INTO operations
          (client_id, operation_id, state, model, report_file, created_at, updated_at, expires_at, gated)
         VALUES (?, ?, 'aborted', NULL, NULL, ?, ?, ?, ?)`
      ).run(
        clientId,
        operationId,
        existing?.created_at ?? nowMs,
        nowMs,
        nowMs + this.operationTtlMs,
        existing?.gated ?? 0
      );

      return { aborted: true, alreadyCommitted: false, used };
    });
  }

  /**
   * Releases a transient `'running'` operation on error/disconnect so retrying with
   * the same `operationId` succeeds cleanly. Never overwrites `'aborted'`, `'ready'`, or `'committed'`.
   */
  async failRunningOperation(params: {
    clientId: string;
    operationId: string;
  }): Promise<void> {
    const { clientId, operationId } = params;
    return this.withTransaction((db) => {
      const existing = db
        .prepare('SELECT state, report_file FROM operations WHERE client_id = ? AND operation_id = ?')
        .get(clientId, operationId) as
        | { state: OperationLifecycleState; report_file: string | null }
        | undefined;

      if (!existing || existing.state === 'running') {
        db.prepare('DELETE FROM reservations WHERE client_id = ? AND operation_id = ?').run(
          clientId,
          operationId
        );
        if (existing) {
          this.removeOpFileQuietly(existing.report_file);
          db.prepare('DELETE FROM operations WHERE client_id = ? AND operation_id = ?').run(
            clientId,
            operationId
          );
        }
      }
    });
  }

  /**
   * Cleans up the cached report file on disk once the client confirms durable IndexedDB save,
   * while keeping the `'committed'` tombstone so retries never double-charge.
   */
  async ackOperationSaved(params: {
    clientId: string;
    operationId: string;
  }): Promise<void> {
    const { clientId, operationId } = params;
    return this.withTransaction((db, nowMs) => {
      const existing = db
        .prepare('SELECT state, report_file FROM operations WHERE client_id = ? AND operation_id = ?')
        .get(clientId, operationId) as
        | { state: OperationLifecycleState; report_file: string | null }
        | undefined;

      if (!existing || existing.state !== 'committed' || !existing.report_file) {
        return;
      }
      this.removeOpFileQuietly(existing.report_file);
      db.prepare(
        'UPDATE operations SET report_file = NULL, acknowledged_at = ?, updated_at = ?, expires_at = ? WHERE client_id = ? AND operation_id = ?'
      ).run(nowMs, nowMs, nowMs + this.committedTombstoneTtlMs, clientId, operationId);
    });
  }

  /**
   * Lists recoverable operations strictly scoped to `clientId` (unacknowledged `committed` reports,
   * unclaimed `ready` reports, or active `running` ops). Enables owner-authorized recovery even
   * when both `indexedDB` and `localStorage` are unavailable in the browser.
   */
  async listRecoverableOperations(clientId: string): Promise<RecoverableOperationSummary[]> {
    return this.withTransaction((db) => {
      const rows = db
        .prepare(
          `SELECT operation_id, state, model, report_file, asset_title, created_at, updated_at, expires_at, gated
           FROM operations
           WHERE client_id = ?
             AND (
               (state = 'committed' AND report_file IS NOT NULL)
               OR (state = 'ready' AND report_file IS NOT NULL)
               OR state = 'running'
             )
           ORDER BY updated_at DESC
           LIMIT 50`
        )
        .all(clientId) as Array<{
        operation_id: string;
        state: 'running' | 'ready' | 'committed';
        model: string | null;
        report_file: string | null;
        asset_title: string | null;
        created_at: number;
        updated_at: number;
        expires_at: number;
        gated: number;
      }>;

      const results: RecoverableOperationSummary[] = [];
      for (const row of rows) {
        let hasReport = false;
        let assetTitle = row.asset_title ?? undefined;
        if (row.report_file) {
          const report = this.readOpReportFile(row.report_file);
          if (report !== undefined) {
            hasReport = true;
            if (!assetTitle) {
              assetTitle = extractAssetTitle(report) ?? undefined;
            }
          }
        }
        if ((row.state === 'committed' || row.state === 'ready') && !hasReport) {
          continue;
        }
        results.push({
          operationId: row.operation_id,
          state: row.state,
          model: row.model ?? undefined,
          assetTitle,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          expiresAt: row.expires_at,
          gated: row.gated === 1,
          hasReport,
        });
      }
      return results;
    });
  }
}

/**
 * Read-only inventory comparing a pre-existing SQLite ledger against a legacy JSON ledger
 * and `.ops/` report files. Identifies provably restorable operations dropped by an earlier
 * faulty migration, conflicts, missing payloads, skipped aborted entries, and orphan files.
 *
 * NEVER mutates the database or filesystem.
 */
export function inventoryFaultyMigrationRepair(
  ledgerPath: string,
  options?: {
    dbPath?: string;
    opsDir?: string;
    nowMs?: number;
    usageTtlMs?: number;
    committedReportTtlMs?: number;
    committedTombstoneTtlMs?: number;
  }
): FaultyMigrationInventory {
  const dbPath = options?.dbPath ?? (ledgerPath.endsWith('.sqlite') ? ledgerPath : `${ledgerPath}.sqlite`);
  const opsDir = options?.opsDir ?? `${ledgerPath}.ops`;
  const nowMs = options?.nowMs ?? Date.now();
  const usageTtlMs = options?.usageTtlMs ?? DEFAULT_USAGE_TTL_MS;
  const committedReportTtlMs = options?.committedReportTtlMs ?? DEFAULT_COMMITTED_REPORT_TTL_MS;
  const committedTombstoneTtlMs =
    options?.committedTombstoneTtlMs ?? DEFAULT_COMMITTED_TOMBSTONE_TTL_MS;

  const legacyLedgerPresent = ledgerPath !== dbPath && fs.existsSync(ledgerPath);
  const sqlitePresent = fs.existsSync(dbPath);

  const restorable: RepairOperationCandidate[] = [];
  const alreadyPresent: RepairOperationCandidate[] = [];
  const skippedAborted: RepairOperationCandidate[] = [];
  const missingPayloads: RepairOperationCandidate[] = [];
  const conflicts: FaultyMigrationInventory['conflicts'] = [];
  const referencedFiles = new Set<string>();
  let identityMismatch = false;

  const existingOps = new Map<
    string,
    {
      client_id: string;
      operation_id: string;
      state: OperationLifecycleState;
      model: string | null;
      report_file: string | null;
      asset_title: string | null;
      created_at: number;
      updated_at: number;
      expires_at: number;
      gated: number;
      acknowledged_at: number | null;
    }
  >();
  let sqliteSecretHex: string | null = null;
  let sqliteSecretInvalid = false;

  if (sqlitePresent) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const secretRow = db
        .prepare("SELECT value FROM meta WHERE key = 'secret_hex'")
        .get() as { value?: unknown } | undefined;
      if (secretRow && typeof secretRow.value === 'string' && /^[0-9a-f]{64}$/i.test(secretRow.value)) {
        sqliteSecretHex = secretRow.value;
      } else {
        sqliteSecretInvalid = true;
      }

      const opCols = db.prepare('PRAGMA table_info(operations)').all() as Array<{ name?: string }>;
      const hasAssetTitle = opCols.some((c) => c.name === 'asset_title');
      const hasAckAt = opCols.some((c) => c.name === 'acknowledged_at');
      const opRows = db
        .prepare(
          `SELECT
            client_id,
            operation_id,
            state,
            model,
            report_file,
            ${hasAssetTitle ? 'asset_title' : 'NULL AS asset_title'},
            created_at,
            updated_at,
            expires_at,
            gated,
            ${hasAckAt ? 'acknowledged_at' : 'NULL AS acknowledged_at'}
           FROM operations`
        )
        .all() as Array<{
        client_id: string;
        operation_id: string;
        state: OperationLifecycleState;
        model: string | null;
        report_file: string | null;
        asset_title: string | null;
        created_at: number;
        updated_at: number;
        expires_at: number;
        gated: number;
        acknowledged_at: number | null;
      }>;
      for (const row of opRows) {
        existingOps.set(`${row.client_id}::${row.operation_id}`, row);
        if (row.report_file) {
          referencedFiles.add(path.basename(row.report_file));
        }
      }
    } finally {
      db.close();
    }
  }

  if (sqlitePresent && sqliteSecretInvalid) {
    identityMismatch = true;
    conflicts.push({
      reason: 'SQLite meta.secret_hex is missing or damaged; signing identity cannot be verified.',
    });
  }

  const seenLegacyKeys = new Set<string>();

  if (legacyLedgerPresent) {
    const raw = fs.readFileSync(ledgerPath, 'utf8');
    const legacy = parseStrictLegacyLedger(raw, opsDir, nowMs, {
      usageTtlMs,
      committedReportTtlMs,
      committedTombstoneTtlMs,
    });

    // D6: Verify exact signing identity match BEFORE emitting any restorable candidates
    if (
      sqlitePresent &&
      (!sqliteSecretHex || legacy.secretHex.toLowerCase() !== sqliteSecretHex.toLowerCase())
    ) {
      identityMismatch = true;
      if (sqliteSecretHex) {
        conflicts.push({
          reason:
            'Legacy ledger secretHex differs from SQLite meta.secret_hex; signing keys do not match and repair is blocked.',
        });
      }
    }

    for (const op of legacy.operations) {
      const key = `${op.clientId}::${op.operationId}`;
      seenLegacyKeys.add(key);
      const candidate: RepairOperationCandidate = {
        clientId: op.clientId,
        operationId: op.operationId,
        state: op.state,
        model: op.model,
        reportFile: op.reportFile,
        assetTitle: op.assetTitle,
        createdAt: op.createdAt,
        updatedAt: op.updatedAt,
        expiresAt: op.expiresAt,
        gated: op.gated,
      };

      const existing = existingOps.get(key);
      if (existing) {
        if (op.reportFile) {
          referencedFiles.add(op.reportFile);
        }
        if (existing.state === 'aborted') {
          skippedAborted.push({ ...candidate, reason: 'SQLite already records this operation as aborted.' });
        } else if (op.reportFileConflict) {
          conflicts.push({
            clientId: op.clientId,
            operationId: op.operationId,
            reason: 'Legacy reportFile does not match expected owner-bound payload filename.',
          });
        } else if (
          // D7: Existing SQLite row points to a payload file that vanished or is corrupt on disk
          existing.report_file &&
          !isValidOpPayloadOnDisk(opsDir, existing.report_file)
        ) {
          missingPayloads.push({
            ...candidate,
            reportFile: existing.report_file,
            reason: 'SQLite operation references a report payload file that is missing or unreadable in .ops directory.',
          });
        } else if (
          // D7: Legacy committed op referenced a report file that is missing on disk, and SQLite
          // holds a null-body committed row with no acknowledgment timestamp
          op.state === 'committed' &&
          op.payloadMissing &&
          existing.state === 'committed' &&
          !existing.report_file &&
          existing.acknowledged_at === null
        ) {
          missingPayloads.push({
            ...candidate,
            reason: 'Paid operation report payload file is missing in .ops directory and was never acknowledged saved.',
          });
        } else if (
          // Legacy still has the valid report file while SQLite lost report_file without acknowledgment
          existing.state === 'committed' &&
          !existing.report_file &&
          existing.acknowledged_at === null &&
          op.state === 'committed' &&
          op.reportFile
        ) {
          conflicts.push({
            clientId: op.clientId,
            operationId: op.operationId,
            reason: 'SQLite committed row has no report_file or acknowledgment while legacy ledger still holds an unacknowledged payload file.',
          });
        } else if (
          existing.state === op.state ||
          (existing.state === 'committed' && (op.state === 'ready' || op.state === 'running'))
        ) {
          alreadyPresent.push({ ...candidate, reason: `Already present in SQLite (${existing.state}).` });
        } else {
          conflicts.push({
            clientId: op.clientId,
            operationId: op.operationId,
            reason: `State conflict: SQLite has "${existing.state}" while legacy ledger has "${op.state}".`,
          });
        }
        continue;
      }

      if (op.state === 'aborted') {
        skippedAborted.push({ ...candidate, reason: 'Legacy operation is aborted; never revived.' });
        continue;
      }

      if (op.reportFileConflict) {
        conflicts.push({
          clientId: op.clientId,
          operationId: op.operationId,
          reason: 'Legacy reportFile does not match expected owner-bound payload filename.',
        });
        continue;
      }

      if (op.payloadMissing) {
        missingPayloads.push({
          ...candidate,
          reason: 'Expected report payload file is missing or unreadable in .ops directory.',
        });
        continue;
      }

      if (op.state !== 'committed' && op.expiresAt <= nowMs) {
        conflicts.push({
          clientId: op.clientId,
          operationId: op.operationId,
          reason: `Legacy ${op.state} operation already expired at ${new Date(op.expiresAt).toISOString()}.`,
        });
        continue;
      }

      if (op.reportFile) {
        referencedFiles.add(op.reportFile);
      }

      // D6: When signing identities conflict, NEVER classify foreign-ledger rows as restorable
      if (!identityMismatch) {
        restorable.push(candidate);
      }
    }
  }

  // D7: Also surface any SQLite-only rows whose referenced report payload vanished on disk
  for (const [key, row] of existingOps.entries()) {
    if (seenLegacyKeys.has(key)) continue;
    if ((row.state === 'committed' || row.state === 'ready') && row.report_file) {
      if (!isValidOpPayloadOnDisk(opsDir, row.report_file)) {
        missingPayloads.push({
          clientId: row.client_id,
          operationId: row.operation_id,
          state: row.state,
          model: row.model,
          reportFile: row.report_file,
          assetTitle: row.asset_title,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          expiresAt: row.expires_at,
          gated: row.gated === 1,
          reason: 'SQLite operation references a report payload file that is missing or unreadable in .ops directory.',
        });
      }
    }
  }

  const orphanFiles: string[] = [];
  if (fs.existsSync(opsDir)) {
    try {
      const files = fs.readdirSync(opsDir).sort();
      for (const file of files) {
        if (!/^op_[0-9a-f]{32}\.json$/i.test(file)) continue;
        if (!referencedFiles.has(file)) {
          orphanFiles.push(file);
        }
      }
    } catch {
      // Ignore unreadable opsDir during inventory
    }
  }

  return {
    ledgerPath,
    dbPath,
    opsDir,
    legacyLedgerPresent,
    sqlitePresent,
    identityMismatch,
    restorable,
    alreadyPresent,
    skippedAborted,
    missingPayloads,
    conflicts,
    orphanFiles,
  };
}

/**
 * Idempotently restores provably matching missing operations from a legacy JSON ledger
 * into an already-migrated SQLite database inside a single `BEGIN IMMEDIATE` transaction.
 *
 * GUARANTEES:
 * - Blocks ALL writes if legacy and SQLite signing identities conflict or are damaged (D6).
 * - Never alters `usage` counts.
 * - Never revives `'aborted'` operations.
 * - Never overwrites existing SQLite operation rows.
 * - Running repeatedly produces 0 duplicate inserts or usage changes.
 */
export function applyFaultyMigrationRepair(
  ledgerPath: string,
  options?: {
    dbPath?: string;
    opsDir?: string;
    nowMs?: number;
    usageTtlMs?: number;
    committedReportTtlMs?: number;
    committedTombstoneTtlMs?: number;
  }
): FaultyMigrationRepairResult {
  const inventoryBefore = inventoryFaultyMigrationRepair(ledgerPath, options);
  if (!inventoryBefore.sqlitePresent) {
    throw new QuotaPersistenceError(
      `Cannot apply faulty-migration repair: SQLite ledger "${inventoryBefore.dbPath}" does not exist.`
    );
  }
  if (inventoryBefore.identityMismatch) {
    throw new QuotaPersistenceError(
      'Cannot apply faulty-migration repair: signing identity mismatch between legacy JSON ledger and SQLite meta.secret_hex.'
    );
  }
  if (inventoryBefore.restorable.length === 0) {
    return {
      inventoryBefore,
      restoredCount: 0,
      restoredOperations: [],
      skippedCount:
        inventoryBefore.alreadyPresent.length +
        inventoryBefore.skippedAborted.length +
        inventoryBefore.missingPayloads.length +
        inventoryBefore.conflicts.length,
      usageModified: false,
    };
  }

  // Re-verify legacy secret for inside-transaction identity guard
  let expectedSecretHex: string | null = null;
  if (inventoryBefore.legacyLedgerPresent) {
    const legacy = parseStrictLegacyLedger(
      fs.readFileSync(ledgerPath, 'utf8'),
      inventoryBefore.opsDir,
      options?.nowMs ?? Date.now(),
      {
        usageTtlMs: options?.usageTtlMs ?? DEFAULT_USAGE_TTL_MS,
        committedReportTtlMs: options?.committedReportTtlMs ?? DEFAULT_COMMITTED_REPORT_TTL_MS,
        committedTombstoneTtlMs:
          options?.committedTombstoneTtlMs ?? DEFAULT_COMMITTED_TOMBSTONE_TTL_MS,
      }
    );
    expectedSecretHex = legacy.secretHex;
  }

  const db = new DatabaseSync(inventoryBefore.dbPath);
  let inTx = false;
  try {
    db.exec('PRAGMA busy_timeout = 15000;');
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = FULL;');

    const cols = db.prepare('PRAGMA table_info(operations)').all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === 'asset_title')) {
      db.exec('ALTER TABLE operations ADD COLUMN asset_title TEXT;');
    }
    if (!cols.some((c) => c.name === 'acknowledged_at')) {
      db.exec('ALTER TABLE operations ADD COLUMN acknowledged_at INTEGER;');
    }

    db.exec('BEGIN IMMEDIATE;');
    inTx = true;

    // D6: Re-confirm signing identity inside the exclusive write transaction
    const liveSecretRow = db
      .prepare("SELECT value FROM meta WHERE key = 'secret_hex'")
      .get() as { value?: unknown } | undefined;
    if (
      !liveSecretRow ||
      typeof liveSecretRow.value !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(liveSecretRow.value) ||
      (expectedSecretHex && liveSecretRow.value.toLowerCase() !== expectedSecretHex.toLowerCase())
    ) {
      throw new QuotaPersistenceError(
        'Cannot apply faulty-migration repair: SQLite meta.secret_hex failed inside-transaction identity verification.'
      );
    }

    const selectExisting = db.prepare(
      'SELECT state FROM operations WHERE client_id = ? AND operation_id = ?'
    );
    const insertOp = db.prepare(
      `INSERT INTO operations
        (client_id, operation_id, state, model, report_file, asset_title, created_at, updated_at, expires_at, gated, acknowledged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const restoredOperations: FaultyMigrationRepairResult['restoredOperations'] = [];
    for (const item of inventoryBefore.restorable) {
      if (item.state === 'aborted') continue;
      const existing = selectExisting.get(item.clientId, item.operationId) as
        | { state: OperationLifecycleState }
        | undefined;
      if (existing) continue;

      const acknowledgedAt =
        item.state === 'committed' && !item.reportFile ? item.updatedAt : null;

      insertOp.run(
        item.clientId,
        item.operationId,
        item.state,
        item.model,
        item.reportFile,
        item.assetTitle,
        item.createdAt,
        item.updatedAt,
        item.expiresAt,
        item.gated ? 1 : 0,
        acknowledgedAt
      );
      restoredOperations.push({
        clientId: item.clientId,
        operationId: item.operationId,
        state: item.state,
      });
    }

    db.exec('COMMIT;');
    inTx = false;

    return {
      inventoryBefore,
      restoredCount: restoredOperations.length,
      restoredOperations,
      skippedCount:
        inventoryBefore.alreadyPresent.length +
        inventoryBefore.skippedAborted.length +
        inventoryBefore.missingPayloads.length +
        inventoryBefore.conflicts.length +
        (inventoryBefore.restorable.length - restoredOperations.length),
      usageModified: false,
    };
  } catch (err) {
    if (inTx) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
    }
    if (err instanceof QuotaPersistenceError) throw err;
    throw new QuotaPersistenceError(
      `Faulty-migration repair failed: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  } finally {
    db.close();
  }
}
