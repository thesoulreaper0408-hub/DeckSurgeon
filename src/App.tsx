import { LandingPage } from './components/LandingPage';
import { readAppLocation, writeAppLocation } from './utils/appLocation';
import { useUiSound } from './utils/useUiSound';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Archive, FileSearch, PlusCircle, X } from 'lucide-react';
import type {
  AnalysisDepth,
  AppGateState,
  AppView,
  AssetSlide,
  AssetType,
  AuditReport,
  BlinkTestSession,
  PersonaId,
  PinSeverity,
  PrimaryGoal,
  RewriteBlock,
  ToastItem,
} from './types/audit';
import {
  DEMO_UNLIMITED_MODE,
  FREE_TEARDOWNS_LIMIT,
} from './config/appConfig';
import {
  buildFlowSyncDemoReport,
  buildNexusGridDemoReport,
} from './data/demos';
import { getDemoSlideImages } from './utils/demoCanvasRenderer';
import {
  commitImportedAuditsToVault,
  deleteAuditFromVault,
  getVaultDurabilitySummary,
  getVaultPersistenceStatus,
  hasPendingVaultWrites,
  listAuditsFromVault,
  loadFullAuditFromVault,
  mergeAndSaveAuditToVault,
  saveAuditMetadataToVault,
  saveAuditToVault,
  subscribeVaultCrossTabSync,
  type VaultPersistenceStatus,
  type VaultTransactionalMergeResult,
} from './utils/vaultStorage';
import {
  generateUuid,
  sanitizeApiAuditResponse,
} from './utils/forensicLogic';
import {
  acquireOperationOwnerLock,
  classifyCancelHttpOutcome,
  classifyClaimHttpOutcome,
  classifyInitialAuditHttpOutcome,
  evaluatePendingOpReconcileAction,
  hasBrowserWebLocks,
  isUsableAuditReportPayload,
  markPendingOperationOwnerClosed,
  mergeRecoveredReportWithLocal,
  OWNER_HEARTBEAT_INTERVAL_MS,
  OWNER_LEASE_TTL_MS,
  parseStrictJsonObject,
  PENDING_OP_KEY_PREFIX,
  probeOperationOwnerLock,
  readPendingOperation,
  readPendingOperations,
  RecoveryRetryScheduler,
  removePendingOperation,
  shouldAckAndClearSavedOperation,
  shouldDropPendingOpOn404,
  upsertPendingOperation,
  type OwnerLockProbeState,
  type PendingAuditOperation,
} from './utils/operationRecovery';
import { downloadPortableSnapshot } from './utils/exportHelpers';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopNav } from './components/TopNav';
import { IntakeLabView } from './components/IntakeLabView';
import { SurgicalTheatreView } from './components/SurgicalTheatreView';
import { SurgeryRoomView } from './components/SurgeryRoomView';
import { ObjectionsMatrixView } from './components/ObjectionsMatrixView';
import { AuditVaultView } from './components/AuditVaultView';
import { BlinkTestModal } from './components/BlinkTestModal';
import { DeltaCompareModal } from './components/DeltaCompareModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { PricingGateModal } from './components/PricingGateModal';
import { PrintExecutiveReport } from './components/PrintExecutiveReport';

const QUOTA_TOKEN_STORAGE_KEY = 'decksurgeon_quota_token_v1';

function getBrowserLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStoredQuotaToken(): string | null {
  try {
    const val = window.localStorage.getItem(QUOTA_TOKEN_STORAGE_KEY);
    return val && val.includes('.') ? val : null;
  } catch {
    return null;
  }
}

function writeStoredQuotaToken(token: string): void {
  try {
    window.localStorage.setItem(QUOTA_TOKEN_STORAGE_KEY, token);
  } catch {
    // Private browsing or blocked storage fallback
  }
}

function toSummaryRecord(report: AuditReport): AuditReport {
  const thumb =
    report.thumbnailDataUrl && report.thumbnailDataUrl.length <= 65_000
      ? report.thumbnailDataUrl
      : report.slides[0]?.imageDataUrl && report.slides[0].imageDataUrl.length <= 65_000
        ? report.slides[0].imageDataUrl
        : null;
  return {
    ...report,
    thumbnailDataUrl: thumb,
    assetsLoaded: false,
    slides: report.slides.map((s) => ({
      ...s,
      imageDataUrl: null,
    })),
  };
}

function DeckSurgeonShell({ initialView = 'home' }: { initialView?: AppView }) {
  const [activeView, setActiveView] = useState<AppView>(initialView);
  const { enabled: soundEnabled, toggle: toggleSound, play } = useUiSound();
  const previousView = useRef(activeView);
  useEffect(() => {
    if (previousView.current === activeView) return;
    previousView.current = activeView;
    window.scrollTo(0, 0);
    const heading = [...document.querySelectorAll<HTMLElement>('.app-interactive-shell main h1')].find(el => el.getClientRects().length > 0);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [activeView]);
  // Lightweight Vault summary index (assetsLoaded: false) to keep memory & listing fast
  const [vaultAudits, setVaultAudits] = useState<AuditReport[]>([]);
  // Currently open hydrated audit report (assetsLoaded: true)
  const [activeAudit, setActiveAudit] = useState<AuditReport | null>(null);
  const [missingReportId, setMissingReportId] = useState<string | null>(null);
  const [printPreviewReport, setPrintPreviewReport] = useState<AuditReport | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [storageWarningDismissed, setStorageWarningDismissed] = useState(false);
  const [pendingSaveCount, setPendingSaveCount] = useState(0);

  // Surgical Theatre state
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [personaFilter, setPersonaFilter] = useState<PersonaId | null>(null);
  const [severityFilter, setSeverityFilter] = useState<PinSeverity | 'all'>('all');
  const [focusedRewriteBlockId, setFocusedRewriteBlockId] = useState<string | null>(null);

  // Modals
  const [blinkModalOpen, setBlinkModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pricingModal, setPricingModal] = useState<{
    open: boolean;
    triggeredByLimit: boolean;
  }>({ open: false, triggeredByLimit: false });
  const [deltaReports, setDeltaReports] = useState<{
    v1: AuditReport;
    v2: AuditReport;
  } | null>(null);

  // Server-backed Monetization / Gate state
  const [gateState, setGateState] = useState<AppGateState>(() => ({
    demoUnlimitedMode: DEMO_UNLIMITED_MODE,
    serverEnforcedGate: false,
    proConfigured: false,
    freeTeardownsUsed: 0,
    freeTeardownLimit: FREE_TEARDOWNS_LIMIT,
    proUnlocked: false,
  }));
  const proTokenRef = useRef<string | null>(null);
  const quotaTokenRef = useRef<string | null>(readStoredQuotaToken());
  const reportRetentionDaysRef = useRef<number>(7);
  const activeAuditRef = useRef<AuditReport | null>(null);
  activeAuditRef.current = activeAudit;
  const navigate = useCallback((view: AppView, reportId = activeAuditRef.current?.id) => {
    writeAppLocation(view, reportId);
    setActiveView(view);
  }, []);

  const navigationSeqRef = useRef(0);
  const vaultWriteQueueRef = useRef<Map<string, Promise<VaultPersistenceStatus>>>(new Map());
  const importCommitQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  type RecoveryChoice = { op: PendingAuditOperation; ready: boolean; gated: boolean };
  const [recoveryChoices, setRecoveryChoices] = useState<RecoveryChoice[]>([]);
  const manualRecoveryRef = useRef(new Map<string, PendingAuditOperation>());
  const wakeRecoveryRef = useRef<(() => void) | null>(null);
  const reconcilingPendingOpsRef = useRef(false);
  const activeAssetTitleRef = useRef<string>('Audit');

  // Live audit progress & operation-scoped cancellation refs
  const [auditProgress, setAuditProgress] = useState<{
    active: boolean;
    phaseIndex: number;
    elapsedMs: number;
    retrying: boolean;
    abortable: boolean;
    committing: boolean;
    statusDetail: string | null;
    error: string | null;
  }>({
    active: false,
    phaseIndex: 0,
    elapsedMs: 0,
    retrying: false,
    abortable: true,
    committing: false,
    statusDetail: null,
    error: null,
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const auditInFlightRef = useRef(false);
  const auditCommittingRef = useRef(false);
  const activeAuditRunIdRef = useRef(0);
  const activeOperationIdRef = useRef<string | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const leaseHeartbeatRef = useRef<number | null>(null);
  const ownerLockHandlesRef = useRef<Map<string, () => void>>(new Map());
  const tabIdRef = useRef<string>(`tab_${generateUuid().replace(/-/g, '').slice(0, 16)}`);
  const mountedRef = useRef(true);

  const releaseOwnerLock = useCallback((operationId?: string | null) => {
    if (!operationId) return;
    const release = ownerLockHandlesRef.current.get(operationId);
    if (release) {
      ownerLockHandlesRef.current.delete(operationId);
      try {
        release();
      } catch {
        // Ignore lock release errors
      }
    }
  }, []);

  const releaseAllOwnerLocks = useCallback(() => {
    for (const release of ownerLockHandlesRef.current.values()) {
      try {
        release();
      } catch {
        // Ignore lock release errors
      }
    }
    ownerLockHandlesRef.current.clear();
  }, []);

  type ResumableAuditState = {
    operationId: string;
    phase: 'initial' | 'claim';
    params: {
      assetTitle: string;
      assetType: AssetType;
      targetIcp: string;
      primaryGoal: PrimaryGoal;
      analysisDepth: AnalysisDepth;
      parentAuditId: string | null;
      slides: AssetSlide[];
    };
  };
  const [resumableAudit, setResumableAudit] = useState<ResumableAuditState | null>(null);
  const resumableAuditRef = useRef<ResumableAuditState | null>(null);
  resumableAuditRef.current = resumableAudit;

  const stopLeaseHeartbeat = useCallback(() => {
    if (leaseHeartbeatRef.current !== null) {
      window.clearInterval(leaseHeartbeatRef.current);
      leaseHeartbeatRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const releaseOwnedOpsOnUnload = () => {
      const storage = getBrowserLocalStorage();
      const activeOpId = activeOperationIdRef.current;
      if (activeOpId) {
        markPendingOperationOwnerClosed(storage, activeOpId, tabIdRef.current);
      }
      const resumableOpId = resumableAuditRef.current?.operationId;
      if (resumableOpId && resumableOpId !== activeOpId) {
        markPendingOperationOwnerClosed(storage, resumableOpId, tabIdRef.current);
      }
      releaseAllOwnerLocks();
    };
    window.addEventListener('pagehide', releaseOwnedOpsOnUnload);
    window.addEventListener('beforeunload', releaseOwnedOpsOnUnload);
    return () => {
      mountedRef.current = false;
      stopLeaseHeartbeat();
      releaseAllOwnerLocks();
      window.removeEventListener('pagehide', releaseOwnedOpsOnUnload);
      window.removeEventListener('beforeunload', releaseOwnedOpsOnUnload);
    };
  }, [stopLeaseHeartbeat, releaseAllOwnerLocks]);

  // Toast stack
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback(
    (type: ToastItem['type'], message: string) => {
      if (type === 'success') play('complete');
      const id = generateUuid();
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    [play]
  );

  const activeAuditId = activeAudit?.id ?? null;

  const hydrateReportById = useCallback(
    async (id: string, fallbackSummary?: AuditReport): Promise<AuditReport | null> => {
      if (activeAudit && activeAudit.id === id && activeAudit.assetsLoaded) {
        return activeAudit;
      }
      const hydrated = await loadFullAuditFromVault(id);
      if (hydrated) return hydrated;
      return fallbackSummary ?? null;
    },
    [activeAudit]
  );

  const syncStorageStatus = useCallback(
    (status: { mode: 'indexeddb' | 'memory_fallback'; warning: string | null }) => {
      if (status.warning) {
        setStorageWarning(status.warning);
        setStorageWarningDismissed(false);
      } else if (status.mode === 'indexeddb' && !hasPendingVaultWrites()) {
        setStorageWarning(null);
      }
    },
    []
  );

  // Serialize Vault mutations per audit ID and return the real VaultPersistenceStatus
  // so callers know whether the write durably committed to IndexedDB or fell back to memory.
  const enqueueVaultWrite = useCallback(
    (
      auditId: string,
      task: () => Promise<VaultPersistenceStatus>,
      signal?: AbortSignal
    ): Promise<VaultPersistenceStatus> => {
      if (signal?.aborted) {
        return Promise.reject(new DOMException('Vault write aborted.', 'AbortError'));
      }
      setPendingSaveCount((c) => c + 1);
      const prevChain = vaultWriteQueueRef.current.get(auditId) ?? Promise.resolve();
      const nextChain: Promise<VaultPersistenceStatus> = prevChain
        .catch(() => undefined)
        .then(async () => {
          if (signal?.aborted) {
            throw new DOMException('Vault write aborted.', 'AbortError');
          }
          const st = await task();
          syncStorageStatus(st);
          return st;
        })
        .finally(() => {
          setPendingSaveCount((c) => Math.max(0, c - 1));
          if (vaultWriteQueueRef.current.get(auditId) === nextChain) {
            vaultWriteQueueRef.current.delete(auditId);
          }
        });
      vaultWriteQueueRef.current.set(auditId, nextChain);
      return nextChain;
    },
    [syncStorageStatus]
  );

  // Warn before closing/reloading tab if Vault writes are still in-flight or unpersisted
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingSaveCount > 0 || hasPendingVaultWrites()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingSaveCount]);

  const applyServerGateStatus = useCallback((raw: Record<string, unknown> | null | undefined) => {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.quotaToken === 'string' && raw.quotaToken.length > 0) {
      quotaTokenRef.current = raw.quotaToken;
      writeStoredQuotaToken(raw.quotaToken);
    }
    if (
      typeof raw.reportRetentionDays === 'number' &&
      Number.isFinite(raw.reportRetentionDays) &&
      raw.reportRetentionDays >= 1
    ) {
      reportRetentionDaysRef.current = Math.round(raw.reportRetentionDays);
    }
    setGateState((prev) => ({
      demoUnlimitedMode:
        typeof raw.gatedMode === 'boolean' ? !raw.gatedMode : prev.demoUnlimitedMode,
      serverEnforcedGate:
        typeof raw.gatedMode === 'boolean' ? raw.gatedMode : prev.serverEnforcedGate,
      proConfigured:
        typeof raw.proConfigured === 'boolean' ? raw.proConfigured : prev.proConfigured,
      proUnlocked:
        typeof raw.proUnlocked === 'boolean' ? raw.proUnlocked : prev.proUnlocked,
      freeTeardownsUsed:
        typeof raw.freeTeardownsUsed === 'number'
          ? raw.freeTeardownsUsed
          : prev.freeTeardownsUsed,
      freeTeardownLimit:
        typeof raw.freeTeardownLimit === 'number'
          ? raw.freeTeardownLimit
          : prev.freeTeardownLimit,
    }));
  }, []);

  // Fetch server gate status on mount (sending persisted quota token and same-origin HttpOnly cookie)
  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = {};
    if (quotaTokenRef.current) {
      headers['x-decksurgeon-quota'] = quotaTokenRef.current;
    }
    fetch('/api/gate-status', { headers, credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) {
          applyServerGateStatus(data as Record<string, unknown>);
        }
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, [applyServerGateStatus]);

  // Merges a recovered server report with the latest durable Vault record INSIDE ONE
  // IndexedDB readwrite transaction (D4) and guards every post-write side effect
  // (pending-handle removal, /api/audit/ack-saved, React state updates) against unmount (D10).
  const persistRecoveredReport = useCallback(
    async (
      recoveredRaw: AuditReport,
      opts: {
        operationId: string;
        quotaToken: string | null;
        assetTitle: string;
        headers: Record<string, string>;
        allowCancelOverride?: boolean;
        isStillActive?: () => boolean;
      }
    ): Promise<{ merged: AuditReport; isDurable: boolean; hadExistingLocal: boolean }> => {
      const storage = getBrowserLocalStorage();
      const txMergeHolder: { value: VaultTransactionalMergeResult | null } = { value: null };
      const saveStatus = await enqueueVaultWrite(recoveredRaw.id, async () => {
        const res = await mergeAndSaveAuditToVault(recoveredRaw, (incoming, latestDurable) => {
          const mergedWithDisk = mergeRecoveredReportWithLocal(incoming, latestDurable);
          const currentMem = activeAuditRef.current;
          if (
            currentMem &&
            currentMem.id === mergedWithDisk.id &&
            (Date.parse(currentMem.updatedAt || '') || 0) >
              (Date.parse(mergedWithDisk.updatedAt || '') || 0)
          ) {
            return mergeRecoveredReportWithLocal(mergedWithDisk, currentMem);
          }
          return mergedWithDisk;
        });
        txMergeHolder.value = res;
        return res.status;
      });

      const merged = txMergeHolder.value?.report ?? { ...recoveredRaw, assetsLoaded: true };
      const hadExistingLocal = txMergeHolder.value?.hadExisting ?? false;
      const isDurable = shouldAckAndClearSavedOperation(saveStatus, hasPendingVaultWrites());

      // D10 LIFECYCLE GUARD: If React unmounted while the IndexedDB write was in flight,
      // stop immediately before removing the recovery handle or sending /api/audit/ack-saved.
      // The Vault write remains durable and the next mount will cleanly finish acknowledgment.
      if ((opts.isStillActive && !opts.isStillActive()) || !mountedRef.current) {
        return { merged, isDurable, hadExistingLocal };
      }

      if (isDurable) {
        manualRecoveryRef.current.delete(opts.operationId);
        removePendingOperation(storage, opts.operationId);
        void fetch('/api/audit/ack-saved', {
          method: 'POST',
          headers: opts.headers,
          credentials: 'same-origin',
          body: JSON.stringify({ operationId: opts.operationId }),
        }).catch(() => undefined);
      } else {
        upsertPendingOperation(
          storage,
          {
            operationId: opts.operationId,
            quotaToken: opts.quotaToken ?? quotaTokenRef.current,
            assetTitle: merged.assetTitle || opts.assetTitle,
            intent: 'claim',
            createdAt: new Date().toISOString(),
          },
          { allowCancelOverride: opts.allowCancelOverride }
        );
      }

      if (resumableAuditRef.current?.operationId === opts.operationId) {
        setResumableAudit(null);
        setAuditProgress((prev) => (prev.error ? { ...prev, error: null } : prev));
      }

      if ((!opts.isStillActive || opts.isStillActive()) && mountedRef.current) {
        const refreshed = await listAuditsFromVault();
        if ((!opts.isStillActive || opts.isStillActive()) && mountedRef.current) {
          setVaultAudits(refreshed);
          setActiveAudit((curr) => {
            if (!curr || curr.id !== merged.id) return curr;
            const currTs = Date.parse(curr.updatedAt || '') || 0;
            const mergedTs = Date.parse(merged.updatedAt || '') || 0;
            return currTs > mergedTs ? mergeRecoveredReportWithLocal(merged, curr) : merged;
          });
        }
      }

      return { merged, isDurable, hadExistingLocal };
    },
    [enqueueVaultWrite]
  );

  // Reconcile ALL pending operations (both local per-op handles and server owner-scoped
  // unacknowledged committed reports discovered via HttpOnly cookie even when both
  // indexedDB and localStorage are blocked). Respects originating-tab ownership leases (D2),
  // preserves pre-registration handles on early 404 (D3), and stops cleanly on unmount (D10).
  const reconcilePendingOperations = useCallback(
    async (scheduler: RecoveryRetryScheduler, generation: number) => {
      if (!scheduler.isActive(generation)) return;
      if (reconcilingPendingOpsRef.current) {
        scheduler.schedule(500, () => void reconcilePendingOperations(scheduler, generation), generation);
        return;
      }

      reconcilingPendingOpsRef.current = true;
      let nextRetryDelayMs: number | null = null;
      const scheduleLater = (delayMs: number) => {
        const bounded = Math.max(500, Math.min(5_000, delayMs));
        nextRetryDelayMs =
          nextRetryDelayMs === null ? bounded : Math.min(nextRetryDelayMs, bounded);
      };

      try {
        const storage = getBrowserLocalStorage();
        const localOps = readPendingOperations(storage);
        const workByOpId = new Map(manualRecoveryRef.current);
        const readyOps = new Map<string, boolean>();
        const paidOps = new Set<string>();
        const choices: RecoveryChoice[] = [];
        let inventoryLoaded = false;
        for (const op of localOps) {
          const selected = manualRecoveryRef.current.get(op.operationId);
          workByOpId.set(op.operationId, selected && op.intent !== 'cancel' ? selected : op);
        }

        // Discover owner-scoped unacknowledged committed reports from the server
        // (authenticated via HttpOnly ds_quota cookie or x-decksurgeon-quota header).
        try {
          const listHeaders: Record<string, string> = {};
          if (quotaTokenRef.current) listHeaders['x-decksurgeon-quota'] = quotaTokenRef.current;
          if (proTokenRef.current) listHeaders.Authorization = `Bearer ${proTokenRef.current}`;
          const listRes = await fetch('/api/audit/pending', {
            method: 'GET',
            headers: listHeaders,
            credentials: 'same-origin',
          });
          if (!scheduler.isActive(generation)) return;
          const listParsed = parseStrictJsonObject(await listRes.text());
          if (!scheduler.isActive(generation)) return;
          if (listRes.ok && listParsed.parseOk && Array.isArray(listParsed.data.operations)) {
            inventoryLoaded = true;
            if (listParsed.data.gateStatus) {
              applyServerGateStatus(listParsed.data.gateStatus as Record<string, unknown>);
            }
            if (
              typeof listParsed.data.retentionDays === 'number' &&
              Number.isFinite(listParsed.data.retentionDays) &&
              listParsed.data.retentionDays >= 1
            ) {
              reportRetentionDaysRef.current = Math.round(listParsed.data.retentionDays);
            }
            for (const rawOp of listParsed.data.operations) {
              if (!rawOp || typeof rawOp !== 'object') continue;
              const rec = rawOp as Record<string, unknown>;
              const opId = typeof rec.operationId === 'string' ? rec.operationId.trim() : '';
              if (opId.length < 8 || rec.hasReport !== true) continue;
              if (rec.state === 'committed') paidOps.add(opId);
              else if (rec.state === 'ready') readyOps.set(opId, rec.gated !== false);
              else continue;

              if (!workByOpId.has(opId)) {
                const timestamp = new Date().toISOString();
                workByOpId.set(opId, {
                  operationId: opId,
                  quotaToken: quotaTokenRef.current,
                  assetTitle: typeof rec.assetTitle === 'string' && rec.assetTitle.trim() ? rec.assetTitle : 'Audit',
                  intent: rec.state === 'committed' ? 'claim' : 'pending_audit',
                  createdAt: timestamp,
                  updatedAt: timestamp,
                });
              }
            }
          }
        } catch {
          // Offline or server unreachable; continue with any local handles
        }

        const pendingList = Array.from(workByOpId.values());


        const hasWebLocksSupport = hasBrowserWebLocks();

        const validateAndNormalizeBackgroundReport = (
          rawReport: Record<string, unknown>,
          fallbackTitle: string
        ): AuditReport | null => {
          if (!isUsableAuditReportPayload(rawReport)) {
            return null;
          }
          try {
            const reportTyped = rawReport as unknown as AuditReport;
            const sanitized = sanitizeApiAuditResponse(rawReport, {
              id: reportTyped.id,
              parentAuditId:
                typeof reportTyped.parentAuditId === 'string' ? reportTyped.parentAuditId : null,
              assetTitle: reportTyped.assetTitle || fallbackTitle,
              assetType: reportTyped.assetType,
              targetIcp: reportTyped.targetIcp,
              primaryGoal: reportTyped.primaryGoal,
              analysisDepth: reportTyped.analysisDepth,
              slides: reportTyped.slides,
              isDemo: false,
              minPins: 1,
              enforceCoverage: false,
            });
            if (!isUsableAuditReportPayload(sanitized)) {
              return null;
            }
            return { ...sanitized, assetsLoaded: true };
          } catch {
            return null;
          }
        };

        for (const pending of pendingList) {
          if (!scheduler.isActive(generation)) return;
          // Never interfere with the operation currently driven by handleStartLiveAudit in this tab
          if (activeOperationIdRef.current === pending.operationId) continue;

          // Re-read the atomic per-op key right before acting so cross-tab cancel & ownership win
          const liveLocal = readPendingOperation(storage, pending.operationId);
          const effectiveOp: PendingAuditOperation = liveLocal
            ? {
                ...pending,
                ...liveLocal,
                intent: liveLocal.intent === 'cancel' ? 'cancel' : manualRecoveryRef.current.get(pending.operationId)?.intent ?? liveLocal.intent,
              }
            : pending;

          const ownerLockState: OwnerLockProbeState | undefined =
            effectiveOp.intent === 'pending_audit' &&
            effectiveOp.ownerTabId !== tabIdRef.current
              ? await probeOperationOwnerLock(effectiveOp.operationId)
              : undefined;
          if (!scheduler.isActive(generation)) return;

          const alreadyPaid = paidOps.has(effectiveOp.operationId);
          const decision = evaluatePendingOpReconcileAction(
            alreadyPaid && effectiveOp.intent === 'pending_audit' ? { ...effectiveOp, intent: 'claim' } : effectiveOp,
            tabIdRef.current,
            Date.now(),
            { ownerLockState, hasWebLocksSupport }
          );
          if (effectiveOp.intent === 'pending_audit' && !alreadyPaid) {
            const ready = readyOps.has(effectiveOp.operationId);
            const leaseExpired = (effectiveOp.ownerLeaseExpiresAt ?? 0) <= Date.now();
            const ownRetry = resumableAuditRef.current?.operationId === effectiveOp.operationId;
            if (decision.action === 'defer_to_owner' || !ready || ownRetry) {
              if (inventoryLoaded && !ownRetry && ownerLockState !== 'held' && leaseExpired) {
                choices.push({ op: effectiveOp, ready, gated: readyOps.get(effectiveOp.operationId) ?? true });
              }
              scheduleLater(3_000);
              continue;
            }
          }

          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          const qTok = effectiveOp.quotaToken ?? quotaTokenRef.current;
          if (qTok) headers['x-decksurgeon-quota'] = qTok;
          if (proTokenRef.current) headers.Authorization = `Bearer ${proTokenRef.current}`;

          if (decision.action === 'cancel') {
            try {
              const res = await fetch('/api/audit/cancel', {
                method: 'POST',
                headers,
                credentials: 'same-origin',
                body: JSON.stringify({ operationId: effectiveOp.operationId }),
              });
              if (!scheduler.isActive(generation)) return;
              const rawText = await res.text();
              if (!scheduler.isActive(generation)) return;
              const parsed = parseStrictJsonObject(rawText);
              if (parsed.parseOk && parsed.data.gateStatus) {
                applyServerGateStatus(parsed.data.gateStatus as Record<string, unknown>);
              }
              const outcome = classifyCancelHttpOutcome({
                expectedOperationId: effectiveOp.operationId,
                status: res.status,
                parseOk: parsed.parseOk,
                data: parsed.data,
              });
              if (outcome.action === 'confirmed_aborted') {
                manualRecoveryRef.current.delete(effectiveOp.operationId);
                removePendingOperation(storage, effectiveOp.operationId);
              } else if (outcome.action === 'recover_committed') {
                const recoveredNormalized = validateAndNormalizeBackgroundReport(
                  outcome.report,
                  effectiveOp.assetTitle
                );
                if (!recoveredNormalized) {
                  // Unusable/damaged payload on already-committed cancel recovery:
                  // NEVER persist to Vault, NEVER send ack-saved, retain handle for retry!
                  scheduleLater(2_500);
                  continue;
                }
                const { merged, hadExistingLocal } = await persistRecoveredReport(
                  recoveredNormalized,
                  {
                    operationId: effectiveOp.operationId,
                    quotaToken: qTok,
                    assetTitle: effectiveOp.assetTitle,
                    headers,
                    allowCancelOverride: true,
                    isStillActive: () => scheduler.isActive(generation),
                  }
                );
                if (scheduler.isActive(generation) && !hadExistingLocal) {
                  showToast(
                    'info',
                    `Recovered already-finalized teardown "${merged.assetTitle}" into Audit Vault.`
                  );
                }
              } else {
                scheduleLater(3_000);
              }
            } catch {
              scheduleLater(3_000);
              // Network unreachable; retain cancel handle for next reconnect/reload
            }
            continue;
          }

          // decision.action === 'claim' | 'claim_after_takeover'
          try {
            const res = await fetch('/api/audit/claim', {
              method: 'POST',
              headers,
              credentials: 'same-origin',
              body: JSON.stringify({ operationId: effectiveOp.operationId }),
            });
            if (!scheduler.isActive(generation)) return;
            const rawText = await res.text();
            if (!scheduler.isActive(generation)) return;
            const parsed = parseStrictJsonObject(rawText);
            if (parsed.parseOk && parsed.data.gateStatus) {
              applyServerGateStatus(parsed.data.gateStatus as Record<string, unknown>);
            }
            const outcome = classifyClaimHttpOutcome({
              expectedOperationId: effectiveOp.operationId,
              status: res.status,
              parseOk: parsed.parseOk,
              data: parsed.data,
            });

            if (outcome.action === 'recovered') {
              const recoveredNormalized = validateAndNormalizeBackgroundReport(
                outcome.report,
                effectiveOp.assetTitle
              );
              if (!recoveredNormalized) {
                // Damaged/unusable background report delivery: NEVER persist to Vault,
                // NEVER send /api/audit/ack-saved, preserve local handle & server copy for retry!
                scheduleLater(2_500);
                continue;
              }
              const { merged, isDurable, hadExistingLocal } = await persistRecoveredReport(
                recoveredNormalized,
                {
                  operationId: effectiveOp.operationId,
                  quotaToken: qTok,
                  assetTitle: effectiveOp.assetTitle,
                  headers,
                  isStillActive: () => scheduler.isActive(generation),
                }
              );
              if (scheduler.isActive(generation) && !hadExistingLocal) {
                showToast(
                  isDurable ? 'success' : 'warning',
                  isDurable
                    ? `Recovered completed teardown "${merged.assetTitle}" into Audit Vault.`
                    : `Recovered "${merged.assetTitle}" into temporary session storage. Server backup retained for up to ${reportRetentionDaysRef.current} days until browser storage is available.`
                );
              }
            } else if (outcome.action === 'drop_terminal') {
              // D3: Protect pre-registration handles from premature deletion on an early or
              // inconclusive 404 (including when lock probe returns 'held' OR 'unknown')
              const latestFor404 =
                readPendingOperation(storage, effectiveOp.operationId) ?? effectiveOp;
              if (res.status === 404 && !shouldDropPendingOpOn404(latestFor404)) {
                scheduleLater(1_500);
              } else {
                manualRecoveryRef.current.delete(effectiveOp.operationId);
                removePendingOperation(storage, effectiveOp.operationId);
              }
            } else if (outcome.action === 'retry_later') {
              scheduleLater(outcome.reason === 'still_running' ? 2_500 : 2_000);
            }
          } catch {
            scheduleLater(3_000);
            // Network unreachable; preserve handle for automatic retry on next reload/online event
          }
        }
        if (inventoryLoaded && scheduler.isActive(generation)) {
          setRecoveryChoices(choices);
        }
      } finally {
        reconcilingPendingOpsRef.current = false;
      }

      if (nextRetryDelayMs !== null && scheduler.isActive(generation)) {
        scheduler.schedule(
          nextRetryDelayMs,
          () => {
            void reconcilePendingOperations(scheduler, generation);
          },
          generation
        );
      }
    },
    [applyServerGateStatus, persistRecoveredReport, showToast]
  );

  // Own the single recovery scheduler, cross-tab storage listener, and BroadcastChannel
  // inside one lifecycle effect so unmounting cleanly cancels every pending timer & listener.
  useEffect(() => {
    const scheduler = new RecoveryRetryScheduler();
    const generation = scheduler.currentGeneration();

    void reconcilePendingOperations(scheduler, generation);

    const onReconnect = () => {
      if (!scheduler.isActive(generation)) return;
      void reconcilePendingOperations(scheduler, generation);
    };

    const onStorageChange = (evt: StorageEvent) => {
      if (!scheduler.isActive(generation)) return;
      if (!evt.key || !evt.key.startsWith(PENDING_OP_KEY_PREFIX)) return;

      // Avoid waking up with unnecessary claim attempts when another live tab simply
      // wrote or refreshed its own pre-commit `pending_audit` lease or Web Lock (D2/D3).
      if (evt.newValue) {
        try {
          const parsed = JSON.parse(evt.newValue) as PendingAuditOperation;
          if (
            parsed.intent === 'pending_audit' &&
            parsed.ownerTabId &&
            parsed.ownerTabId !== tabIdRef.current &&
            parsed.ownerClosed !== true
          ) {
            void probeOperationOwnerLock(parsed.operationId).then((ownerLockState) => {
              if (!scheduler.isActive(generation)) return;
              const decision = evaluatePendingOpReconcileAction(
                parsed,
                tabIdRef.current,
                Date.now(),
                { ownerLockState, hasWebLocksSupport: hasBrowserWebLocks() }
              );
              if (decision.action === 'defer_to_owner') {
                scheduler.schedule(
                  decision.retryAfterMs,
                  () => {
                    void reconcilePendingOperations(scheduler, generation);
                  },
                  generation
                );
                return;
              }
              void reconcilePendingOperations(scheduler, generation);
            });
            return;
          }
        } catch {
          // Fall through to normal reconciliation
        }
      }
      void reconcilePendingOperations(scheduler, generation);
    };

    const unsubscribeVaultSync = subscribeVaultCrossTabSync(() => {
      if (!scheduler.isActive(generation)) return;
      void listAuditsFromVault().then((refreshed) => {
        if (scheduler.isActive(generation)) {
          setVaultAudits(refreshed);
        }
      });
      const currentOpen = activeAuditRef.current;
      if (currentOpen) {
        void loadFullAuditFromVault(currentOpen.id).then((latestDisk) => {
          if (!scheduler.isActive(generation) || !latestDisk) return;
          setActiveAudit((curr) => {
            if (!curr || curr.id !== latestDisk.id) return curr;
            const currTs = Date.parse(curr.updatedAt || '') || 0;
            const diskTs = Date.parse(latestDisk.updatedAt || '') || 0;
            return diskTs > currTs ? latestDisk : curr;
          });
        });
      }
    });

    wakeRecoveryRef.current = onReconnect;
    window.addEventListener('online', onReconnect);
    window.addEventListener('focus', onReconnect);
    window.addEventListener('storage', onStorageChange);

    return () => {
      wakeRecoveryRef.current = null;
      scheduler.dispose();
      unsubscribeVaultSync();
      window.removeEventListener('online', onReconnect);
      window.removeEventListener('focus', onReconnect);
      window.removeEventListener('storage', onStorageChange);
    };
  }, [reconcilePendingOperations]);

  useEffect(() => {
    if (activeView === 'vault') wakeRecoveryRef.current?.();
  }, [activeView]);

  function chooseRecovery(op: PendingAuditOperation, intent: 'claim' | 'cancel') {
    if (manualRecoveryRef.current.has(op.operationId)) return;
    const storage = getBrowserLocalStorage();
    const selected = { ...op, intent };
    const recorded = storage ? upsertPendingOperation(storage, selected) : selected;
    if (!recorded) {
      showToast('warning', 'The saved recovery instruction could not be read. Retry when storage is available.');
      return;
    }
    manualRecoveryRef.current.set(op.operationId, recorded);
    setRecoveryChoices(current => current.filter(choice => choice.op.operationId !== op.operationId));
    wakeRecoveryRef.current?.();
  }

  // Hydrate Vault summaries from IndexedDB on mount + handle URL deep links with navigation ownership
  useEffect(() => {
    let mounted = true;
    async function restoreLocation(fromHistory = false) {
      const navSeq = navigationSeqRef.current;
      const isStartupNavCurrent = () => mounted && navigationSeqRef.current === navSeq;
      const route = readAppLocation();
      if (fromHistory) {
        setMissingReportId(null);
        setPrintPreviewReport(null);
        setShortcutsOpen(false);
        setPricingModal({open: false, triggeredByLimit: false});
        setBlinkModalOpen(false);
        setDeltaReports(null);
        if (!route.auditId && !route.autostart) {
          setActiveView(route.view);
          return;
        }
      }
      const stored = await listAuditsFromVault();
      if (!mounted) return;
      setVaultAudits(stored);
      const status = getVaultPersistenceStatus();
      if (status.warning) {
        setStorageWarning(status.warning);
      }

      // If the user already navigated (e.g., clicked Vault or Intake) while initial listing ran,
      // do not override their latest view selection with startup deep-link/autostart hydration.
      if (!isStartupNavCurrent()) return;

      const requestedId = route.auditId;

      if (requestedId) {
        const inMemory = activeAuditRef.current?.id === requestedId ? activeAuditRef.current : null;
        const found = inMemory ?? stored.find(a => a.id === requestedId);
        if (found) {
          const full = inMemory ?? (await loadFullAuditFromVault(found.id)) ?? found;
          if (!isStartupNavCurrent()) return;
          setMissingReportId(null);
          setActiveAudit(full);
          setActiveSlideIndex(0);
          setSelectedPinId(full.pins.find((p) => p.slideIndex === 0)?.id ?? null);
          setPersonaFilter(null);
          setSeverityFilter('all');
          setFocusedRewriteBlockId(null);
          setActiveView(route.view);
        } else {
          if (!isStartupNavCurrent()) return;
          setActiveAudit(null);
          setMissingReportId(requestedId.slice(0, 120));
        }
      } else if (route.autostart) {
        const existingDemo = stored.find((a) => a.id === 'demo-flowsync-v1');
        let demoReport: AuditReport;
        if (existingDemo) {
          const hydrated = (await loadFullAuditFromVault(existingDemo.id)) ?? existingDemo;
          if (!isStartupNavCurrent()) return;
          const freshImages = getDemoSlideImages('demo-flowsync-v1');
          demoReport = {
            ...hydrated,
            assetsLoaded: true,
            slides: hydrated.slides.map((s, idx) => ({
              ...s,
              imageDataUrl: freshImages[idx] ?? s.imageDataUrl,
            })),
          };
        } else {
          demoReport = { ...buildFlowSyncDemoReport(), assetsLoaded: true };
          await saveAuditToVault(demoReport);
          if (!mounted) return;
          setVaultAudits((prev) => [
            toSummaryRecord(demoReport),
            ...prev.filter((a) => a.id !== demoReport.id),
          ]);
          if (!isStartupNavCurrent()) return;
        }
        if (!isStartupNavCurrent()) return;
        setActiveAudit(demoReport);
        setActiveSlideIndex(0);
        setSelectedPinId(demoReport.pins.find((p) => p.slideIndex === 0)?.id ?? null);
        writeAppLocation('theatre', demoReport.id, true);
        setActiveView('theatre');
      }
    }

    const onHistoryChange = () => {
      navigationSeqRef.current += 1;
      void restoreLocation(true);
    };
    window.addEventListener('popstate', onHistoryChange);
    void restoreLocation();
    return () => {
      mounted = false;
      window.removeEventListener('popstate', onHistoryChange);
    };
  }, [showToast]);

  // Persist metadata-only mutations to activeAudit in strict order without rewriting heavy slide blobs
  const mutateActiveAudit = useCallback(
    (updater: (report: AuditReport) => AuditReport) => {
      setActiveAudit((curr) => {
        if (!curr) return curr;
        const updated: AuditReport = {
          ...updater(curr),
          updatedAt: new Date().toISOString(),
          assetsLoaded: true,
        };
        activeAuditRef.current = updated;
        const summary = toSummaryRecord(updated);
        setVaultAudits((prev) => {
          const idx = prev.findIndex((a) => a.id === updated.id);
          if (idx === -1) return [summary, ...prev];
          const copy = [...prev];
          copy[idx] = {
            ...summary,
            thumbnailDataUrl: summary.thumbnailDataUrl ?? prev[idx].thumbnailDataUrl ?? null,
          };
          return copy;
        });
        void enqueueVaultWrite(updated.id, () => saveAuditMetadataToVault(updated));
        return updated;
      });
    },
    [enqueueVaultWrite]
  );

  const handleLoadDemo = useCallback(
    async (demoId: 'demo-flowsync-v1' | 'demo-nexusgrid-v1', pinId?: string) => {
      const navSeq = ++navigationSeqRef.current;
      const existingSummary = vaultAudits.find((a) => a.id === demoId);
      const existingHydrated = existingSummary
        ? await loadFullAuditFromVault(demoId)
        : null;
      if (navigationSeqRef.current !== navSeq) return;

      const freshImages = getDemoSlideImages(demoId);
      const report: AuditReport = existingHydrated
        ? {
            ...existingHydrated,
            assetsLoaded: true,
            slides: existingHydrated.slides.map((s, idx) => ({
              ...s,
              imageDataUrl: freshImages[idx] ?? s.imageDataUrl,
            })),
          }
        : {
            ...(demoId === 'demo-flowsync-v1'
              ? buildFlowSyncDemoReport()
              : buildNexusGridDemoReport()),
            assetsLoaded: true,
          };

      await enqueueVaultWrite(report.id, () => saveAuditToVault(report));
      if (navigationSeqRef.current !== navSeq) return;

      const storedSummaries = await listAuditsFromVault();
      if (navigationSeqRef.current !== navSeq) return;
      const savedSummary = storedSummaries.find((a) => a.id === report.id) ?? toSummaryRecord(report);

      setVaultAudits((prev) => [
        savedSummary,
        ...prev.filter((a) => a.id !== report.id),
      ]);
      const requestedPin = report.pins.find(pin => pin.id === pinId) ?? report.pins.find(pin => pin.slideIndex === 0);
      setActiveAudit(report);
      setActiveSlideIndex(requestedPin?.slideIndex ?? 0);
      setSelectedPinId(requestedPin?.id ?? null);
      setPersonaFilter(null);
      setSeverityFilter('all');
      navigate('theatre', report.id);
      play('complete');
    },
    [vaultAudits, enqueueVaultWrite, play, navigate]
  );

  const stopProgressTimer = () => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };

  const waitWithAbort = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        window.clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = window.setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });

  const handleAbortAudit = useCallback(() => {
    // Irrevocable commit boundary: once Phase 2 claim / Vault commit begins,
    // cancellation is closed so UI state, server credit, and Vault durability never diverge.
    if (auditCommittingRef.current) {
      return;
    }

    const opIdToCancel = activeOperationIdRef.current;
    const assetTitleForOp = activeAssetTitleRef.current || 'Audit';
    activeOperationIdRef.current = null;
    stopLeaseHeartbeat();
    setResumableAudit(null);
    // Advance operation run token so any late settlement from the aborted run is completely ignored
    activeAuditRunIdRef.current += 1;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const resetProgressUi = () => {
      auditInFlightRef.current = false;
      auditCommittingRef.current = false;
      stopProgressTimer();
      stopLeaseHeartbeat();
      if (!mountedRef.current) return;
      setAuditProgress({
        active: false,
        phaseIndex: 0,
        elapsedMs: 0,
        retrying: false,
        abortable: true,
        committing: false,
        statusDetail: null,
        error: null,
      });
    };

    const finalizeConfirmedAbortUi = () => {
      resetProgressUi();
      if (mountedRef.current) {
        showToast('info', 'Teardown aborted. Your uploaded slides and inputs were preserved.');
      }
    };

    const finalizeUnconfirmedAbortUi = () => {
      resetProgressUi();
      if (mountedRef.current) {
        showToast(
          'warning',
          'Could not confirm cancellation with the server — pending operation retained and will reconcile automatically once reconnected.'
        );
      }
    };

    if (!opIdToCancel) {
      finalizeConfirmedAbortUi();
      return;
    }

    // Persist the cancellation intent BEFORE releasing the owner Web Lock or calling
    // /api/audit/cancel so a sibling tab or immediate reload sees 'cancel' (never 'pending_audit').
    const storage = getBrowserLocalStorage();
    upsertPendingOperation(storage, {
      operationId: opIdToCancel,
      quotaToken: quotaTokenRef.current,
      assetTitle: assetTitleForOp,
      intent: 'cancel',
      createdAt: new Date().toISOString(),
    });
    releaseOwnerLock(opIdToCancel);

    // Coordinate server-side cancellation BEFORE confirming "Teardown aborted" so a delayed
    // HTTP 200 or failed cancel request can never claim an unconfirmed abort or leak a credit.
    setAuditProgress((prev) => ({
      ...prev,
      abortable: false,
      statusDetail: 'Confirming teardown cancellation with server...',
    }));

    void (async () => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (proTokenRef.current) headers.Authorization = `Bearer ${proTokenRef.current}`;
        if (quotaTokenRef.current) headers['x-decksurgeon-quota'] = quotaTokenRef.current;

        const res = await fetch('/api/audit/cancel', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ operationId: opIdToCancel }),
        });
        if (!mountedRef.current) return;
        const rawText = await res.text();
        if (!mountedRef.current) return;
        const parsed = parseStrictJsonObject(rawText);
        if (parsed.parseOk && parsed.data.gateStatus) {
          applyServerGateStatus(parsed.data.gateStatus as Record<string, unknown>);
        }

        const outcome = classifyCancelHttpOutcome({
          expectedOperationId: opIdToCancel,
          status: res.status,
          parseOk: parsed.parseOk,
          data: parsed.data,
        });

        if (outcome.action === 'confirmed_aborted') {
          removePendingOperation(storage, opIdToCancel);
          finalizeConfirmedAbortUi();
          return;
        }

        if (outcome.action === 'recover_committed') {
          const recoveredRaw = {
            ...(outcome.report as unknown as AuditReport),
            assetsLoaded: true,
          };
          const { merged } = await persistRecoveredReport(recoveredRaw, {
            operationId: opIdToCancel,
            quotaToken: quotaTokenRef.current,
            assetTitle: assetTitleForOp,
            headers,
            allowCancelOverride: true,
            isStillActive: () => mountedRef.current,
          });
          if (!mountedRef.current) return;
          resetProgressUi();
          showToast(
            'info',
            `Teardown had already finalized on the server — recovered "${merged.assetTitle}" into Vault.`
          );
          return;
        }

        // Unconfirmed cancellation (5xx, non-2xx, truncated JSON, ambiguous body):
        // keep handle persisted with intent: 'cancel' and NEVER falsely declare "Teardown aborted".
        finalizeUnconfirmedAbortUi();
      } catch {
        // Network error reaching /api/audit/cancel: preserve cancel handle and warn honestly.
        finalizeUnconfirmedAbortUi();
      }
    })();
  }, [applyServerGateStatus, persistRecoveredReport, showToast, stopLeaseHeartbeat]);

  const handleStartLiveAudit = useCallback(
    async (
      params: {
        assetTitle: string;
        assetType: AssetType;
        targetIcp: string;
        primaryGoal: PrimaryGoal;
        analysisDepth: AnalysisDepth;
        parentAuditId: string | null;
        slides: AssetSlide[];
      },
      options?: {
        forceNew?: boolean;
        reuseOperationId?: string;
        startAtClaim?: boolean;
      }
    ) => {
      if (auditInFlightRef.current) return;

      const isReusingExistingOp = Boolean(options?.reuseOperationId && !options?.forceNew);
      if (!isReusingExistingOp) {
        if (resumableAuditRef.current?.operationId) {
          releaseOwnerLock(resumableAuditRef.current.operationId);
        }
        setResumableAudit(null);
      }

      // Bypass client-side quota cap pre-check when retrying an existing operationId so
      // final-slot recovery ALWAYS reaches the server to resolve the existing operation.
      if (
        !isReusingExistingOp &&
        gateState.serverEnforcedGate &&
        !gateState.proUnlocked &&
        gateState.freeTeardownsUsed >= gateState.freeTeardownLimit
      ) {
        setPricingModal({ open: true, triggeredByLimit: true });
        return;
      }

      // Capture navigation ownership token at audit initiation so if the user navigates
      // elsewhere while inference or Vault saving is in flight, completion won't hijack their view.
      const auditNavSeq = ++navigationSeqRef.current;
      const runId = ++activeAuditRunIdRef.current;
      const operationId = isReusingExistingOp
        ? options!.reuseOperationId!
        : `op_${generateUuid().replace(/-/g, '').slice(0, 24)}`;
      const resumeDirectlyAtClaim = Boolean(isReusingExistingOp && options?.startAtClaim);

      activeOperationIdRef.current = operationId;
      activeAssetTitleRef.current = params.assetTitle;
      auditInFlightRef.current = true;
      auditCommittingRef.current = resumeDirectlyAtClaim;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const startedAt = performance.now();

      const isCurrentRun = () =>
        mountedRef.current &&
        activeAuditRunIdRef.current === runId &&
        !controller.signal.aborted;

      setAuditProgress({
        active: true,
        phaseIndex: resumeDirectlyAtClaim ? 4 : 0,
        elapsedMs: 0,
        retrying: isReusingExistingOp,
        abortable: !resumeDirectlyAtClaim,
        committing: resumeDirectlyAtClaim,
        statusDetail: resumeDirectlyAtClaim
          ? 'Resuming existing teardown operation without spending another credit...'
          : isReusingExistingOp
            ? 'Retrying existing teardown operation cleanly...'
            : null,
        error: null,
      });

      stopProgressTimer();
      stopLeaseHeartbeat();
      timerIntervalRef.current = window.setInterval(() => {
        if (activeAuditRunIdRef.current !== runId || !mountedRef.current) return;
        setAuditProgress((prev) =>
          prev.active ? { ...prev, elapsedMs: performance.now() - startedAt } : prev
        );
      }, 100);

      const buildAuthHeaders = (includeTwoPhase = false): Record<string, string> => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (includeTwoPhase) {
          headers['x-decksurgeon-two-phase'] = '1';
        }
        if (proTokenRef.current) {
          headers.Authorization = `Bearer ${proTokenRef.current}`;
        }
        if (quotaTokenRef.current) {
          headers['x-decksurgeon-quota'] = quotaTokenRef.current;
        }
        return headers;
      };

      const storage = getBrowserLocalStorage();

      try {
        let rawReportPayload: unknown = undefined;
        let needsPhaseTwoClaim = resumeDirectlyAtClaim;
        let directAlreadyCommitted = false;
        let directPendingSaveConfirmation = false;
        let enteredClaimPhase = resumeDirectlyAtClaim;
        let claimDroppedTerminal = false;

        if (!resumeDirectlyAtClaim) {
          await waitWithAbort(160, controller.signal);
          if (!isCurrentRun()) return;

          setAuditProgress((prev) => ({ ...prev, phaseIndex: 1 }));
          const payload = JSON.stringify({
            operationId,
            assetTitle: params.assetTitle,
            assetType: params.assetType,
            targetIcp: params.targetIcp,
            primaryGoal: params.primaryGoal,
            analysisDepth: params.analysisDepth,
            parentAuditId: params.parentAuditId,
            slides: params.slides,
          });
          await waitWithAbort(120, controller.signal);
          if (!isCurrentRun()) return;

          setAuditProgress((prev) => ({ ...prev, phaseIndex: 2 }));

          // D2/D3: Acquire exclusive browser-engine Web Lock BEFORE persisting `pending_audit`
          // so sibling tabs see `ownerLockHeld === true` even if this tab's JS thread is paused
          // past any timer lease, and NEVER spend a credit or delete the handle while Abort is open.
          let ownerLockBound = ownerLockHandlesRef.current.has(operationId);
          if (!ownerLockBound) {
            const lockHandle = await acquireOperationOwnerLock(operationId);
            if (!isCurrentRun()) {
              lockHandle.release();
              return;
            }
            if (lockHandle.acquired) {
              ownerLockHandlesRef.current.set(operationId, lockHandle.release);
              ownerLockBound = true;
            }
          }

          // Persist atomic per-operation handle WITH explicit originator tab ownership BEFORE
          // POST /api/audit so sibling tabs defer while Abort is enabled (D2/D3) and a
          // truncated/interrupted response preserves this exact operationId for recovery.
          upsertPendingOperation(storage, {
            operationId,
            quotaToken: quotaTokenRef.current,
            assetTitle: params.assetTitle,
            intent: 'pending_audit',
            createdAt: new Date().toISOString(),
            ownerTabId: tabIdRef.current,
            ownerLeaseExpiresAt: Date.now() + OWNER_LEASE_TTL_MS,
            ownerClosed: false,
            ownerLockBound,
          });

          // Keep the originator ownership lease alive while Phase 1 is running
          leaseHeartbeatRef.current = window.setInterval(() => {
            if (
              !mountedRef.current ||
              activeAuditRunIdRef.current !== runId ||
              auditCommittingRef.current ||
              activeOperationIdRef.current !== operationId
            ) {
              stopLeaseHeartbeat();
              return;
            }
            const cur = readPendingOperation(storage, operationId);
            if (!cur || cur.intent !== 'pending_audit') {
              stopLeaseHeartbeat();
              return;
            }
            upsertPendingOperation(storage, {
              operationId,
              quotaToken: quotaTokenRef.current,
              assetTitle: params.assetTitle,
              intent: 'pending_audit',
              createdAt: cur.createdAt,
              ownerTabId: tabIdRef.current,
              ownerLeaseExpiresAt: Date.now() + OWNER_LEASE_TTL_MS,
              ownerClosed: false,
              ownerLockBound,
            });
          }, OWNER_HEARTBEAT_INTERVAL_MS);

          const executeAuditFetch = async () => {
            try {
              const response = await fetch('/api/audit', {
                method: 'POST',
                headers: buildAuthHeaders(true),
                credentials: 'same-origin',
                body: payload,
                signal: controller.signal,
              });
              const rawText = await response.text();
              const parsed = parseStrictJsonObject(rawText);
              if (parsed.parseOk && parsed.data.gateStatus) {
                applyServerGateStatus(parsed.data.gateStatus as Record<string, unknown>);
              }
              const outcome = classifyInitialAuditHttpOutcome({
                status: response.status,
                parseOk: parsed.parseOk,
                data: parsed.data,
              });
              return {
                status: response.status,
                parseOk: parsed.parseOk,
                data: parsed.data,
                outcome,
              };
            } catch (fetchErr) {
              if (controller.signal.aborted) {
                throw fetchErr;
              }
              const errMsg =
                fetchErr instanceof Error
                  ? fetchErr.message
                  : 'Network connection interrupted during teardown.';
              return {
                status: 0,
                parseOk: false,
                data: {} as Record<string, unknown>,
                outcome: classifyInitialAuditHttpOutcome({
                  status: 0,
                  parseOk: false,
                  data: { error: errMsg },
                }),
              };
            }
          };

          let result = await executeAuditFetch();
          if (!isCurrentRun()) return;

          if (result.outcome.action === 'transient_error' && result.outcome.retryable) {
            setAuditProgress((prev) => ({
              ...prev,
              retrying: true,
              statusDetail:
                result.status === 429
                  ? 'Rate limit detected — auto-retrying once cleanly (Attempt 2/2)...'
                  : 'Transient engine error detected — auto-retrying once cleanly (Attempt 2/2)...',
            }));
            await waitWithAbort(850, controller.signal);
            if (!isCurrentRun()) return;

            // Respect cross-tab cancellation before retrying
            if (readPendingOperation(storage, operationId)?.intent === 'cancel') return;

            result = await executeAuditFetch();
            if (!isCurrentRun()) return;
          }

          if (result.outcome.action === 'limit_reached') {
            stopLeaseHeartbeat();
            removePendingOperation(storage, operationId);
            releaseOwnerLock(operationId);
            setResumableAudit(null);
            activeOperationIdRef.current = null;
            stopProgressTimer();
            setAuditProgress({
              active: false,
              phaseIndex: 0,
              elapsedMs: 0,
              retrying: false,
              abortable: true,
              committing: false,
              statusDetail: null,
              error: null,
            });
            setPricingModal({ open: true, triggeredByLimit: true });
            return;
          }

          if (result.outcome.action === 'aborted') {
            stopLeaseHeartbeat();
            removePendingOperation(storage, operationId);
            releaseOwnerLock(operationId);
            setResumableAudit(null);
            activeOperationIdRef.current = null;
            stopProgressTimer();
            setAuditProgress({
              active: false,
              phaseIndex: 0,
              elapsedMs: 0,
              retrying: false,
              abortable: true,
              committing: false,
              statusDetail: null,
              error: null,
            });
            showToast('info', 'Teardown was aborted on the server.');
            return;
          }

          if (
            result.outcome.action === 'terminal_error' ||
            result.outcome.action === 'transient_error'
          ) {
            stopLeaseHeartbeat();
            if (result.outcome.action === 'terminal_error') {
              removePendingOperation(storage, operationId);
              releaseOwnerLock(operationId);
              setResumableAudit(null);
            } else {
              // D1: Preserve this exact operationId (and keep owner Web Lock held until
              // Retry Now / Start New Analysis / unload) so clicking "Retry Now" resolves
              // the existing operation instead of spawning a second credit charge!
              setResumableAudit({
                operationId,
                phase: 'initial',
                params,
              });
            }
            throw new Error(result.outcome.errorMessage);
          }

          if (!isCurrentRun()) return;

          // Cross-tab cancel-wins gate: if another tab marked this operation cancelled,
          // NEVER proceed to Phase 2 claim.
          if (readPendingOperation(storage, operationId)?.intent === 'cancel') {
            stopLeaseHeartbeat();
            releaseOwnerLock(operationId);
            return;
          }

          // SINGLE IRREVOCABLE CANCELLATION BOUNDARY:
          // Lock cancellation synchronously BEFORE calling Phase 2 /api/audit/claim (which
          // increments quota) and BEFORE queueing the Vault write, so Abort can NEVER fire
          // once quota is charged or Vault persistence starts.
          stopLeaseHeartbeat();
          auditCommittingRef.current = true;
          setAuditProgress((prev) => ({
            ...prev,
            phaseIndex: 4,
            retrying: false,
            abortable: false,
            committing: true,
            statusDetail:
              result.outcome.action === 'reconcile_pending'
                ? 'Connection interrupted — reconciling completed teardown from server...'
                : 'Teardown complete — saving report to Audit Vault...',
          }));

          rawReportPayload =
            result.outcome.action === 'direct_report' ? result.outcome.report : undefined;
          directAlreadyCommitted =
            result.outcome.action === 'direct_report' && result.outcome.alreadyCommitted;
          directPendingSaveConfirmation = result.data?.pendingSaveConfirmation === true;
          needsPhaseTwoClaim =
            result.outcome.action === 'ready_to_claim' ||
            result.outcome.action === 'reconcile_pending';
        }

        if (needsPhaseTwoClaim) {
          enteredClaimPhase = true;
          // Promote per-op key to 'claim' BEFORE releasing owner Web Lock (respecting cancel-wins)
          const savedOp = upsertPendingOperation(storage, {
            operationId,
            quotaToken: quotaTokenRef.current,
            assetTitle: params.assetTitle,
            intent: 'claim',
            createdAt: new Date().toISOString(),
          });
          releaseOwnerLock(operationId);
          if (savedOp?.intent === 'cancel') {
            return;
          }

          const performClaimAttempt = async () => {
            try {
              const claimResponse = await fetch('/api/audit/claim', {
                method: 'POST',
                headers: buildAuthHeaders(false),
                credentials: 'same-origin',
                body: JSON.stringify({ operationId }),
              });
              const claimRawText = await claimResponse.text();
              const claimParsed = parseStrictJsonObject(claimRawText);
              if (claimParsed.parseOk && claimParsed.data.gateStatus) {
                applyServerGateStatus(claimParsed.data.gateStatus as Record<string, unknown>);
              }
              const claimOutcome = classifyClaimHttpOutcome({
                expectedOperationId: operationId,
                status: claimResponse.status,
                parseOk: claimParsed.parseOk,
                data: claimParsed.data,
              });
              return { status: claimResponse.status, claimParsed, claimOutcome };
            } catch (networkErr) {
              const errMsg =
                networkErr instanceof Error
                  ? networkErr.message
                  : 'Connection interrupted while retrieving the completed audit.';
              return {
                status: 0,
                claimParsed: { parseOk: false, data: { error: errMsg } as Record<string, unknown> },
                claimOutcome: classifyClaimHttpOutcome({
                  expectedOperationId: operationId,
                  status: 0,
                  parseOk: false,
                  data: { error: errMsg },
                }),
              };
            }
          };

          let claimAttempt = await performClaimAttempt();
          if (!mountedRef.current) return;
          if (
            claimAttempt.claimOutcome.action === 'retry_later' &&
            claimAttempt.claimOutcome.reason === 'still_running'
          ) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
            if (!mountedRef.current) return;
            if (readPendingOperation(storage, operationId)?.intent === 'cancel') {
              return;
            }
            claimAttempt = await performClaimAttempt();
            if (!mountedRef.current) return;
          }

          const { status: claimStatus, claimParsed, claimOutcome } = claimAttempt;

          if (claimOutcome.action === 'drop_terminal') {
            claimDroppedTerminal = true;
            removePendingOperation(storage, operationId);
            setResumableAudit(null);
            const claimErr =
              typeof claimParsed.data.error === 'string' && claimParsed.data.error.trim()
                ? claimParsed.data.error
                : `Failed to claim completed audit (HTTP ${claimStatus}).`;
            throw new Error(claimErr);
          }

          if (claimOutcome.action !== 'recovered') {
            // D1: Keep THIS EXACT operationId in resumable state (phase: 'claim') so clicking
            // "Retry Now" calls /api/audit/claim directly for operationId with ZERO second
            // provider call and ZERO second credit charge!
            setResumableAudit({
              operationId,
              phase: 'claim',
              params,
            });
            const claimErr =
              claimOutcome.reason === 'invalid_report_payload'
                ? 'Received an incomplete or corrupted audit report from the claim response. Click Retry Now to retrieve this operation without spending another credit.'
                : claimParsed.parseOk &&
                    typeof claimParsed.data.error === 'string' &&
                    claimParsed.data.error.trim()
                  ? `${claimParsed.data.error} Click Retry Now to retrieve this operation without spending another credit.`
                  : 'Connection interrupted while retrieving the completed audit. Click Retry Now (or reload) to retrieve your paid report without spending another credit.';
            throw new Error(claimErr);
          }

          rawReportPayload = claimOutcome.report;
        } else {
          if (directAlreadyCommitted || directPendingSaveConfirmation) {
            enteredClaimPhase = true;
          }
          releaseOwnerLock(operationId);
        }

        let report: AuditReport;
        try {
          report = {
            ...sanitizeApiAuditResponse(rawReportPayload, {
              parentAuditId: params.parentAuditId,
              assetTitle: params.assetTitle,
              assetType: params.assetType,
              targetIcp: params.targetIcp,
              primaryGoal: params.primaryGoal,
              analysisDepth: params.analysisDepth,
              slides: params.slides,
              isDemo: false,
              enforceCoverage: true,
            }),
            assetsLoaded: true,
          };
        } catch (validationErr) {
          // D1: If a paid claim response failed client-side validation (e.g., altered/incomplete
          // report body), NEVER drop resumableAudit — keep this exact operationId bound to
          // phase: 'claim' so clicking Retry Now replays /api/audit/claim with 0 extra charge!
          if (enteredClaimPhase && !claimDroppedTerminal) {
            setResumableAudit({
              operationId,
              phase: 'claim',
              params,
            });
            const detail =
              validationErr instanceof Error ? validationErr.message : 'Invalid audit report payload.';
            throw new Error(
              `${detail} Click Retry Now to retrieve this operation without spending another credit.`
            );
          }
          throw validationErr;
        }

        // D4: Route foreground completion through the EXACT SAME single-transaction Vault merge
        // as background recovery so a delayed foreground claim response NEVER overwrites newer
        // durable proof checkoffs, custom copy edits, angle selections, or Blink Test state!
        const txMergeHolder: { value: VaultTransactionalMergeResult | null } = { value: null };
        const saveStatus = await enqueueVaultWrite(report.id, async () => {
          const res = await mergeAndSaveAuditToVault(report, (incoming, latestDurable) => {
            const mergedWithDisk = mergeRecoveredReportWithLocal(incoming, latestDurable);
            const currentMem = activeAuditRef.current;
            if (
              currentMem &&
              currentMem.id === mergedWithDisk.id &&
              (Date.parse(currentMem.updatedAt || '') || 0) >
                (Date.parse(mergedWithDisk.updatedAt || '') || 0)
            ) {
              return mergeRecoveredReportWithLocal(mergedWithDisk, currentMem);
            }
            return mergedWithDisk;
          });
          txMergeHolder.value = res;
          return res.status;
        });
        const finalReport = txMergeHolder.value?.report ?? report;
        const isDurable = shouldAckAndClearSavedOperation(saveStatus, hasPendingVaultWrites());
        const hasServerRecoveryCopy =
          needsPhaseTwoClaim || directAlreadyCommitted || directPendingSaveConfirmation;

        // D10 LIFECYCLE GUARD: If React unmounted during the Vault write, stop BEFORE
        // clearing the pending handle or sending /api/audit/ack-saved.
        if (!mountedRef.current) {
          return;
        }

        activeOperationIdRef.current = null;
        setResumableAudit(null);
        if (hasServerRecoveryCopy) {
          if (isDurable) {
            // Durable IndexedDB commit confirmed: safe to clear recovery handle and release server copy
            removePendingOperation(storage, operationId);
            void fetch('/api/audit/ack-saved', {
              method: 'POST',
              headers: buildAuthHeaders(false),
              credentials: 'same-origin',
              body: JSON.stringify({ operationId }),
            }).catch(() => undefined);
          } else {
            // IndexedDB is blocked or writes are still pending (memory_fallback):
            // NEVER call /api/audit/ack-saved and KEEP the recovery handle persisted so a reload
            // recovers the paid report from the server with zero duplicate charge!
            upsertPendingOperation(storage, {
              operationId,
              quotaToken: quotaTokenRef.current,
              assetTitle: finalReport.assetTitle || params.assetTitle,
              intent: 'claim',
              createdAt: new Date().toISOString(),
            });
          }
        } else {
          removePendingOperation(storage, operationId);
        }

        const refreshed = await listAuditsFromVault();
        if (!mountedRef.current) return;
        const savedSummary =
          refreshed.find((a) => a.id === finalReport.id) ?? toSummaryRecord(finalReport);

        setVaultAudits((prev) => [
          savedSummary,
          ...prev.filter((a) => a.id !== finalReport.id),
        ]);

        stopProgressTimer();
        setAuditProgress({
          active: false,
          phaseIndex: 0,
          elapsedMs: 0,
          retrying: false,
          abortable: true,
          committing: false,
          statusDetail: null,
          error: null,
        });

        // Respect navigation ownership: ONLY auto-open Theatre if the user did not
        // explicitly navigate away while inference or Vault saving was in progress.
        if (navigationSeqRef.current === auditNavSeq) {
          setActiveAudit((curr) => {
            if (curr && curr.id === finalReport.id) {
              const currTs = Date.parse(curr.updatedAt || '') || 0;
              const finalTs = Date.parse(finalReport.updatedAt || '') || 0;
              return currTs > finalTs ? mergeRecoveredReportWithLocal(finalReport, curr) : finalReport;
            }
            return finalReport;
          });
          setActiveSlideIndex(0);
          setSelectedPinId(finalReport.pins.find((p) => p.slideIndex === 0)?.id ?? null);
          setPersonaFilter(null);
          setSeverityFilter('all');
          navigate('theatre', finalReport.id);
          showToast(
            isDurable ? 'success' : 'warning',
            isDurable
              ? `Forensic teardown complete — ${finalReport.compositeScore}/100 (${finalReport.verdictBand}).`
              : `Forensic teardown complete — ${finalReport.compositeScore}/100. Browser storage unavailable; server backup retained for up to ${reportRetentionDaysRef.current} days.`
          );
        } else {
          showToast(
            isDurable ? 'success' : 'warning',
            isDurable
              ? `Saved "${finalReport.assetTitle}" (${finalReport.compositeScore}/100) to Audit Vault.`
              : `Saved "${finalReport.assetTitle}" (${finalReport.compositeScore}/100) in temporary session mode; server backup retained for up to ${reportRetentionDaysRef.current} days.`
          );
        }
      } catch (err) {
        if (
          !isCurrentRun() ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        activeOperationIdRef.current = null;
        stopProgressTimer();
        stopLeaseHeartbeat();
        const msg =
          err instanceof Error
            ? err.message
            : 'Unexpected network error during teardown.';
        setAuditProgress((prev) => ({
          ...prev,
          active: false,
          retrying: false,
          abortable: true,
          committing: false,
          statusDetail: null,
          error: msg,
        }));
        showToast('error', msg);
      } finally {
        // Ownership check: never let an older cancelled run clear a newer run's lock or controller
        if (activeAuditRunIdRef.current === runId) {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
          if (activeOperationIdRef.current === operationId) {
            activeOperationIdRef.current = null;
          }
          // Release owner Web Lock UNLESS this operation is preserved in resumableAudit phase 'initial'
          if (
            resumableAuditRef.current?.operationId !== operationId ||
            resumableAuditRef.current?.phase !== 'initial'
          ) {
            releaseOwnerLock(operationId);
          }
          auditInFlightRef.current = false;
          auditCommittingRef.current = false;
          stopProgressTimer();
          stopLeaseHeartbeat();
        }
      }
    },
    [
      gateState,
      navigate,
      showToast,
      applyServerGateStatus,
      enqueueVaultWrite,
      stopLeaseHeartbeat,
      releaseOwnerLock,
    ]
  );

  // D1: User-initiated "Retry Now" resumes the exact interrupted operationId without
  // minting a new operation or spending a second credit.
  const handleRetryPendingAudit = useCallback(async () => {
    const pending = resumableAuditRef.current;
    if (!pending) return;
    await handleStartLiveAudit(pending.params, {
      reuseOperationId: pending.operationId,
      startAtClaim: pending.phase === 'claim',
    });
  }, [handleStartLiveAudit]);

  // Global keyboard shortcuts (suppressed inside inputs/textareas/selects)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (blinkModalOpen) {
          setBlinkModalOpen(false);
          return;
        }
        if (deltaReports) {
          setDeltaReports(null);
          return;
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (pricingModal.open) {
          setPricingModal({ open: false, triggeredByLimit: false });
          return;
        }
        if (auditProgress.active && auditProgress.abortable) {
          handleAbortAudit();
          return;
        }
        return;
      }

      if (inEditable) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (
        printPreviewReport ||
        !activeAudit ||
        blinkModalOpen ||
        deltaReports ||
        shortcutsOpen ||
        pricingModal.open
      ) {
        return;
      }

      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setBlinkModalOpen(true);
        return;
      }

      if (activeView === 'theatre') {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setActiveSlideIndex((prev) => {
            const nextIdx = Math.max(0, prev - 1);
            const firstOnSlide = activeAudit.pins.find((p) => p.slideIndex === nextIdx);
            setSelectedPinId(firstOnSlide ? firstOnSlide.id : null);
            return nextIdx;
          });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setActiveSlideIndex((prev) => {
            const nextIdx = Math.min(activeAudit.slides.length - 1, prev + 1);
            const firstOnSlide = activeAudit.pins.find((p) => p.slideIndex === nextIdx);
            setSelectedPinId(firstOnSlide ? firstOnSlide.id : null);
            return nextIdx;
          });
        } else if (e.key === '1') {
          setPersonaFilter((prev) => (prev === 'cfo' ? null : 'cfo'));
        } else if (e.key === '2') {
          setPersonaFilter((prev) => (prev === 'visitor' ? null : 'visitor'));
        } else if (e.key === '3') {
          setPersonaFilter((prev) => (prev === 'copywriter' ? null : 'copywriter'));
        } else if (e.key === '0') {
          setPersonaFilter(null);
          setSeverityFilter('all');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    printPreviewReport,
    activeAudit,
    activeView,
    blinkModalOpen,
    deltaReports,
    shortcutsOpen,
    pricingModal.open,
    auditProgress.active,
    auditProgress.abortable,
    handleAbortAudit,
  ]);

  const handleSelectView = (view: AppView) => {
    navigationSeqRef.current += 1;
    if (missingReportId) {
      setMissingReportId(null);
    }
    if (view !== activeView) play('select');
    navigate(view);
  };

  const handleOpenAudit = async (audit: AuditReport) => {
    const navSeq = ++navigationSeqRef.current;
    setMissingReportId(null);
    const full = (await hydrateReportById(audit.id, audit)) ?? audit;
    if (navigationSeqRef.current !== navSeq) return;
    setActiveAudit(full);
    setActiveSlideIndex(0);
    setSelectedPinId(full.pins.find((p) => p.slideIndex === 0)?.id ?? null);
    setPersonaFilter(null);
    setSeverityFilter('all');
    navigate('theatre', full.id);
  };

  const handleOpenPrintReport = async (audit: AuditReport) => {
    const navSeq = ++navigationSeqRef.current;
    const full = (await hydrateReportById(audit.id, audit)) ?? audit;
    if (navigationSeqRef.current !== navSeq) return;
    setPrintPreviewReport(full);
  };

  const handleExportSnapshot = async (audit: AuditReport) => {
    try {
      const full = (await hydrateReportById(audit.id, audit)) ?? audit;
      const exported = downloadPortableSnapshot(full);
      if (exported.format === 'DECKSURGEON_VAULT_BACKUP') {
        showToast(
          'success',
          `Exported heavy report as restorable Vault backup (${exported.filename}).`
        );
      } else {
        showToast('success', 'Exported .decksurgeon.json snapshot.');
      }
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Unable to export portable snapshot.'
      );
    }
  };

  const handleDeleteAudit = async (id: string) => {
    const res = await deleteAuditFromVault(id);
    setVaultAudits((prev) => prev.filter((a) => a.id !== id));
    if (printPreviewReport?.id === id) {
      setPrintPreviewReport(null);
    }
    if (activeAudit?.id === id) {
      setActiveAudit(null);
      if (activeView !== 'vault' && activeView !== 'intake') {
        handleSelectView('vault');
      }
    }
    if (!res.durable && res.warning) {
      setStorageWarning(res.warning);
      setStorageWarningDismissed(false);
      showToast('warning', res.warning);
    } else {
      showToast('info', 'Audit permanently removed from Vault.');
    }
  };

  const handleImportAudits = (
    reports: AuditReport[],
    importNavSeq?: number
  ): Promise<AuditReport[]> => {
    if (reports.length === 0) return Promise.resolve([]);
    const effectiveNavSeq =
      importNavSeq !== undefined
        ? importNavSeq
        : reports.length === 1
          ? ++navigationSeqRef.current
          : navigationSeqRef.current;

    // Commit imported audits inside ONE cross-tab-serialized IndexedDB readwrite transaction
    // using insert-only `metaStore.add()` so concurrent browser tabs importing snapshots with
    // the same source ID can NEVER overwrite each other's reports or break Delta links.
    const commitTask = importCommitQueueRef.current
      .catch(() => undefined)
      .then(async (): Promise<AuditReport[]> => {
        setPendingSaveCount((c) => c + 1);
        try {
          const { committedIncoming, updatedExisting, status } =
            await commitImportedAuditsToVault(reports);
          syncStorageStatus(status);

          const refreshedSummaries = await listAuditsFromVault();
          setVaultAudits(refreshedSummaries);

          // Keep activeAudit's parentAuditId in sync if it was reconciled by a newly imported sibling part
          if (updatedExisting.length > 0) {
            setActiveAudit((curr) => {
              if (!curr) return curr;
              const patched = updatedExisting.find((u) => u.id === curr.id);
              return patched
                ? {
                    ...curr,
                    parentAuditId: patched.parentAuditId,
                    importProvenance: patched.importProvenance,
                  }
                : curr;
            });
          }

          if (committedIncoming.length === 1 && navigationSeqRef.current === effectiveNavSeq) {
            const full: AuditReport = { ...committedIncoming[0], assetsLoaded: true };
            setMissingReportId(null);
            setActiveAudit(full);
            setActiveSlideIndex(0);
            setSelectedPinId(full.pins.find((p) => p.slideIndex === 0)?.id ?? null);
            setPersonaFilter(null);
            setSeverityFilter('all');
            navigate('theatre', full.id);
          }

          return committedIncoming;
        } finally {
          setPendingSaveCount((c) => Math.max(0, c - 1));
        }
      });

    importCommitQueueRef.current = commitTask;
    return commitTask;
  };

  const handleOpenDeltaCompare = async (v1Id: string, v2Id: string) => {
    const navSeq = ++navigationSeqRef.current;
    const aSummary = vaultAudits.find((x) => x.id === v1Id);
    const bSummary = vaultAudits.find((x) => x.id === v2Id);
    if (!aSummary || !bSummary) {
      showToast('warning', 'One of the selected audits is no longer in your Vault.');
      return;
    }
    const [v1Full, v2Full] = await Promise.all([
      hydrateReportById(v1Id, aSummary),
      hydrateReportById(v2Id, bSummary),
    ]);
    if (navigationSeqRef.current !== navSeq) return;
    if (!v1Full || !v2Full) {
      showToast('warning', 'Unable to load both audits for comparison.');
      return;
    }
    setDeltaReports({ v1: v1Full, v2: v2Full });
  };

  const handleJumpToRewrite = (blockId: string) => {
    navigationSeqRef.current += 1;
    setFocusedRewriteBlockId(blockId);
    navigate('surgery');
  };

  const handleJumpToPin = (pinId: string) => {
    if (!activeAudit) return;
    const pin = activeAudit.pins.find((p) => p.id === pinId);
    if (pin) {
      navigationSeqRef.current += 1;
      setActiveSlideIndex(pin.slideIndex);
      setSelectedPinId(pin.id);
      setPersonaFilter(null);
      setSeverityFilter('all');
      navigate('theatre');
    }
  };

  const handleUpdateRewriteBlock = (
    blockId: string,
    updater: (block: RewriteBlock) => RewriteBlock
  ) => {
    mutateActiveAudit((report) => ({
      ...report,
      rewrites: report.rewrites.map((b) => (b.id === blockId ? updater(b) : b)),
    }));
  };

  const handleToggleProofAsset = (objectionId: string) => {
    mutateActiveAudit((report) => ({
      ...report,
      objections: report.objections.map((o) =>
        o.id === objectionId
          ? { ...o, proofAssetCompleted: !o.proofAssetCompleted }
          : o
      ),
    }));
  };

  const handleSaveBlinkSession = (session: BlinkTestSession) => {
    mutateActiveAudit((report) => ({
      ...report,
      lastBlinkTestSession: session,
    }));
  };

  return (
    <>
      {/* Interactive application shell */}
      <div style={printPreviewReport ? { display: 'none' } : undefined} onClickCapture={event => {
        const button = (event.target as Element).closest<HTMLButtonElement>('button[data-sound]');
        if (button && !button.disabled && button.getAttribute('aria-pressed') !== 'true' && button.getAttribute('aria-selected') !== 'true') play('select');
      }} className="app-interactive-shell min-h-screen bg-[#F4F4F1] text-[#1F2629] flex flex-col overflow-x-clip">
        <TopNav
          activeView={activeView}
          onSelectView={handleSelectView}
          activeAudit={activeAudit}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          savingVault={pendingSaveCount > 0}
          gateState={gateState}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenPricing={() =>
            setPricingModal({ open: true, triggeredByLimit: false })
          }
        />

        {storageWarning && !storageWarningDismissed && (
          <div
            role="status"
            aria-label="Storage persistence notice"
            className="bg-[#81520C]/12 border-b border-[#81520C]/35 px-4 py-2 text-xs text-[#81520C]"
          >
            <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="leading-snug">{storageWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setStorageWarningDismissed(true)}
                aria-label="Dismiss storage notice"
                className="p-1 rounded-[3px] text-[#81520C] hover:bg-[#81520C]/20 shrink-0 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex-1">
          {missingReportId ? (
            <section
              aria-label="Audit report not found"
              className="max-w-[680px] mx-auto px-4 sm:px-6 py-16 sm:py-24"
            >
              <div className="bg-[#FFFFFF] border border-[#D6D8D6] rounded-[6px] p-6 sm:p-8 shadow-2xl">
                <div className="flex items-center gap-2 text-[#81520C] font-mono-clinical text-[11px] uppercase tracking-[0.14em] mb-3">
                  <FileSearch className="w-4 h-4 shrink-0" />
                  <span>RECORD NOT FOUND // VAULT LOOKUP</span>
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1F2629] tracking-tight mb-2">
                  This Audit Report Is Unavailable
                </h1>
                <p className="text-sm text-[#465155] leading-relaxed mb-5">
                  The requested audit ID could not be found in your local Vault. It may have been deleted, cleared from browser storage, or belong to another device.
                </p>

                <div className="bg-[#F4F4F1] border border-[#D6D8D6] rounded-[4px] px-3.5 py-2.5 mb-6 flex items-center justify-between gap-3 overflow-x-auto">
                  <span className="font-mono-clinical text-[11px] uppercase tracking-wider text-[#576266] shrink-0">
                    REQUESTED ID
                  </span>
                  <code className="font-mono-clinical text-xs text-[#81520C] break-all">
                    {missingReportId}
                  </code>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectView('vault')}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-[4px] bg-[#324E5B] text-[#F4F4F1] font-mono-clinical text-xs font-bold uppercase tracking-wider hover:bg-[#7DD3FC] transition-colors"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Go to Audit Vault ({vaultAudits.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectView('intake')}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-[4px] bg-[#EBEEED] border border-[#9EA9AB] text-[#1F2629] font-mono-clinical text-xs font-bold uppercase tracking-wider hover:border-[#324E5B] transition-colors"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    New audit
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <>
              {activeView === 'home' && <LandingPage onStart={() => handleSelectView('intake')} onOpenSample={handleLoadDemo} />}
              <div hidden={activeView !== 'intake'}>
                <IntakeLabView isVisible={activeView === 'intake' && !printPreviewReport}
                  vaultAudits={vaultAudits}
                  onLoadDemo={handleLoadDemo}
                  onStartLiveAudit={handleStartLiveAudit}
                  auditProgress={auditProgress}
                  hasResumableOperation={Boolean(resumableAudit)}
                  onRetryPendingAudit={handleRetryPendingAudit}
                  onAbortAudit={handleAbortAudit}
                  onClearAuditError={() => {
                    setResumableAudit(null);
                    setAuditProgress((prev) => ({
                      ...prev,
                      error: null,
                      retrying: false,
                      statusDetail: null,
                    }));
                  }}
                  onShowToast={showToast}
                />
              </div>

              {activeView === 'theatre' && activeAudit && (
                <SurgicalTheatreView
                  report={activeAudit}
                  activeSlideIndex={activeSlideIndex}
                  onChangeSlide={(idx) => {
                    setActiveSlideIndex(idx);
                    const firstOnSlide = activeAudit.pins.find((p) => p.slideIndex === idx);
                    setSelectedPinId(firstOnSlide ? firstOnSlide.id : null);
                  }}
                  selectedPinId={selectedPinId}
                  onSelectPin={setSelectedPinId}
                  onSelectPinAndSlide={(pinId, slideIdx) => {
                    setActiveSlideIndex(slideIdx);
                    setSelectedPinId(pinId);
                  }}
                  personaFilter={personaFilter}
                  onChangePersonaFilter={setPersonaFilter}
                  severityFilter={severityFilter}
                  onChangeSeverityFilter={setSeverityFilter}
                  onOpenBlinkTest={() => setBlinkModalOpen(true)}
                  onJumpToRewrite={handleJumpToRewrite}
                  onOpenDeltaCompare={(v1Id, v2Id) => {
                    void handleOpenDeltaCompare(v1Id, v2Id);
                  }}
                  onPrintPdf={() => setPrintPreviewReport(activeAudit)}
                  onShowToast={showToast}
                />
              )}

              {activeView === 'surgery' && activeAudit && (
                <SurgeryRoomView
                  paidToken={proTokenRef.current}
                  report={activeAudit}
                  focusedBlockId={focusedRewriteBlockId}
                  onUpdateRewriteBlock={handleUpdateRewriteBlock}
                  onJumpToPin={handleJumpToPin}
                  onShowToast={showToast}
                />
              )}

              {activeView === 'objections' && activeAudit && (
                <ObjectionsMatrixView
                  report={activeAudit}
                  onToggleProofAsset={handleToggleProofAsset}
                  onShowToast={showToast}
                />
              )}

              {activeView === 'vault' && recoveryChoices.length > 0 && (
                <section aria-label="Interrupted teardowns" className="mb-4 rounded border border-[#ABB1B0] bg-[#FFFFFF] p-4">
                  <h2 className="text-sm font-semibold">Interrupted teardowns</h2>
                  {recoveryChoices.map(({ op, ready, gated }) => (
                    <div key={op.operationId} className="mt-3 flex flex-wrap items-center gap-2">
                      <p className="mr-auto min-w-0 break-words text-sm">
                        {op.assetTitle}
                        <span className="block text-xs text-[#465155]">
                          {ready ? 'Ready to save in Vault.' : 'Awaiting server confirmation.'}
                        </span>
                      </p>
                      {ready && (
                        <button type="button" onClick={() => chooseRecovery(op, 'claim')}
                          className="min-h-11 rounded bg-[#1F2629] px-3 text-xs font-semibold text-[#F4F4F1]">
                          {gated ? 'Finish & use 1 credit' : 'Finish teardown'}
                        </button>
                      )}
                      <button type="button" onClick={() => chooseRecovery(op, 'cancel')}
                        className="min-h-11 rounded border border-[#ABB1B0] px-3 text-xs">
                        Cancel teardown
                      </button>
                    </div>
                  ))}
                </section>
              )}
              {activeView === 'vault' && (
                <AuditVaultView
                  audits={vaultAudits}
                  activeAuditId={activeAuditId}
                  durabilitySummary={getVaultDurabilitySummary(
                    vaultAudits.map((a) => a.id)
                  )}
                  onBeginImportNavigation={() => ++navigationSeqRef.current}
                  onOpenAudit={(audit) => {
                    void handleOpenAudit(audit);
                  }}
                  onOpenPrintReport={(audit) => {
                    void handleOpenPrintReport(audit);
                  }}
                  onExportSnapshot={handleExportSnapshot}
                  onDeleteAudit={handleDeleteAudit}
                  onImportAudits={handleImportAudits}
                  onOpenDeltaCompare={(v1Id, v2Id) => {
                    void handleOpenDeltaCompare(v1Id, v2Id);
                  }}
                  onGoToIntake={() => handleSelectView('intake')}
                  onShowToast={showToast}
                />
              )}
            </>
          )}
        </div>

        {/* Modals */}
        {blinkModalOpen && activeAudit && (
          <BlinkTestModal
            report={activeAudit}
            onClose={() => setBlinkModalOpen(false)}
            onSelectPin={handleJumpToPin}
            onSaveSession={handleSaveBlinkSession}
          />
        )}

        {deltaReports && (
          <DeltaCompareModal
            v1={deltaReports.v1}
            v2={deltaReports.v2}
            onClose={() => setDeltaReports(null)}
          />
        )}

        {shortcutsOpen && (
          <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
        )}

        {pricingModal.open && (
          <PricingGateModal
            gateState={gateState}
            triggeredByLimit={pricingModal.triggeredByLimit}
            onUnlockPro={(token, used, limit) => {
              proTokenRef.current = token;
              setGateState((prev) => ({ ...prev, proUnlocked: true, freeTeardownsUsed: used, freeTeardownLimit: limit }));
              showToast('success', 'Paid pass activated.');
            }}
            onClose={() =>
              setPricingModal({ open: false, triggeredByLimit: false })
            }
          />
        )}

        {/* Toast Telemetry Stack */}
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[300px] max-w-[calc(100vw-2rem)] pointer-events-none"
        >
          {toasts.map((toast) => {
            const borderCol =
              toast.type === 'success'
                ? '#276748'
                : toast.type === 'error'
                  ? '#A93124'
                  : toast.type === 'warning'
                    ? '#81520C'
                    : '#324E5B';
            return (
              <div
                key={toast.id}
                className="pointer-events-auto bg-[#FFFFFF] border rounded-[4px] px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)] flex items-start justify-between gap-2 text-xs text-[#1F2629]"
                style={{ borderColor: borderCol }}
              >
                <span className="leading-snug">{toast.message}</span>
                <button
                  type="button"
                  onClick={() =>
                    setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                  }
                  aria-label="Dismiss notification"
                  className="text-[#576266] hover:text-[#1F2629] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Fallback Print-to-PDF Report when user presses Ctrl/Cmd+P directly inside Surgical Theatre */}
      <PrintExecutiveReport report={printPreviewReport ?? activeAudit}
        mode={printPreviewReport ? 'preview' : 'print-only'}
        onClose={() => setPrintPreviewReport(null)}
        onPrint={() => window.print()}
      />
    </>
  );
}

export default function App() {
  const [recoveryState, setRecoveryState] = useState<{
    key: number;
    initialView: AppView;
  }>(() => {
    const route = readAppLocation();
    return { key: 0, initialView: route.auditId || route.autostart ? 'intake' : route.view };
  });

  return (
    <ErrorBoundary
      onResetToVault={() => {
        writeAppLocation('vault', null, true);
        setRecoveryState((prev) => ({
          key: prev.key + 1,
          initialView: 'vault',
        }));
      }}
    >
      <DeckSurgeonShell
        key={recoveryState.key}
        initialView={recoveryState.initialView}
      />
    </ErrorBoundary>
  );
}
