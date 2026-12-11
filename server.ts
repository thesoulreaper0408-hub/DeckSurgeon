import { readGrant, paidLimits, allowance, checkInput, PlanLimitError, type PaidAction } from './src/utils/paidPlan.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, type GenerateContentParameters } from '@google/genai';
import {
  FULL_AUDIT_RESPONSE_SCHEMA,
  FULL_AUDIT_SYSTEM_INSTRUCTION,
  REROLL_RESPONSE_SCHEMA,
  REROLL_SYSTEM_INSTRUCTION,
} from './src/utils/aiPrompts.ts';
import {
  MAX_AUDIT_PAYLOAD_BYTES,
  MAX_RAW_COPY_CHARS,
  countWords,
  isValidRasterDataUrl,
  postProcessAuditOutput,
  sanitizePlainText,
  stripMarkdownCodeFences,
  validateRewriteAngles,
} from './src/utils/forensicLogic.ts';
import type {
  AnalysisDepth,
  AssetSlide,
  AssetType,
  PrimaryGoal,
} from './src/types/audit.ts';
import {
  DurableQuotaStore,
  QuotaPersistenceError,
  loadProjectEnv,
  loadProjectQuotaConfig,
} from './src/utils/quotaStore.ts';
import {
  validateLargePngStreamAsync,
  validateRasterBinaryPayloadDetailed,
} from './src/utils/imageBounds.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env then .env.local from project root with shared precedence (shell env > .env.local > .env)
loadProjectEnv(__dirname);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';
const AUDIT_TIMEOUT_MS = 90_000;
const REROLL_TIMEOUT_MS = 35_000;

const MAX_QUOTA_CLIENTS = 10_000;

function isServerGatedMode(): boolean {
  return process.env.DECKSURGEON_GATED_MODE === 'true';
}

function getFreeTeardownLimit(): number {
  const parsed = Number.parseInt(process.env.FREE_TEARDOWNS_LIMIT ?? '3', 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(100, parsed) : 3;
}

function createAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add a valid Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      retryOptions: { attempts: 1 },
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrlParts(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  return { mimeType, data: match[2] };
}

function extractErrorMessage(
  err: unknown,
  opts?: { timedOut?: boolean; validationFailure?: boolean }
): {
  status: number;
  message: string;
  retryable: boolean;
} {
  if (err instanceof PlanLimitError) return { status: err.status, message: err.message, retryable: false };
  if (opts?.timedOut) {
    return {
      status: 504,
      message:
        'Forensic AI timed out before completing the teardown. Retry now or switch to Standard Mode.',
      retryable: true,
    };
  }
  if (opts?.validationFailure) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 502,
      message: `Forensic AI returned an invalid or incomplete response: ${detail.slice(0, 220)}`,
      retryable: true,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|not configured/i.test(msg)) {
    return {
      status: 401,
      message:
        'Gemini API key is missing or invalid. Please check your key in Settings > Secrets.',
      retryable: false,
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota|rate.?limit/i.test(msg)) {
    return {
      status: 429,
      message:
        'Gemini API rate limit or quota reached. Auto-retry or retry shortly.',
      retryable: true,
    };
  }
  if (/503|502|504|UNAVAILABLE|DEADLINE_EXCEEDED|timeout|overloaded/i.test(msg)) {
    return {
      status: 503,
      message:
        'Forensic AI service is temporarily overloaded or timed out. Retry now or switch to Standard Mode.',
      retryable: true,
    };
  }
  if (/abort|cancel/i.test(msg)) {
    return { status: 499, message: 'Request aborted by user.', retryable: false };
  }
  return {
    status: 500,
    message: msg.slice(0, 280) || 'Forensic AI engine failed to complete the teardown.',
    retryable: true,
  };
}

interface RequestLifecycle {
  signal: AbortSignal;
  isDisconnected: () => boolean;
  isTimedOut: () => boolean;
  cleanup: () => void;
}

/**
 * Binds real HTTP client disconnect detection (res 'close' before writableEnded + req 'aborted')
 * and a hard server deadline to a single AbortController passed downstream to @google/genai.
 */
function bindRequestLifecycle(
  req: Request,
  res: Response,
  timeoutMs: number
): RequestLifecycle {
  const controller = new AbortController();
  let clientDisconnected = false;
  let timedOut = false;

  const onDisconnect = () => {
    if (!clientDisconnected && !res.writableEnded) {
      clientDisconnected = true;
      controller.abort(new Error('Client disconnected'));
    }
  };

  const onResClose = () => {
    if (!res.writableEnded) {
      onDisconnect();
    }
  };

  req.on('aborted', onDisconnect);
  res.on('close', onResClose);

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Server deadline exceeded'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    isDisconnected: () => clientDisconnected,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      req.off('aborted', onDisconnect);
      res.off('close', onResClose);
    },
  };
}

const VALID_ASSET_TYPES = new Set<AssetType>(['pitch_deck', 'landing_page', 'raw_copy']);
const VALID_GOALS = new Set<PrimaryGoal>([
  'raise_capital',
  'book_demos',
  'direct_checkout',
  'lead_capture',
]);
const VALID_DEPTHS = new Set<AnalysisDepth>(['standard', 'deep_forensic']);

const QUOTA_COOKIE_NAME = 'ds_quota';
const QUOTA_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setQuotaCookie(req: Request, res: Response, quotaToken: string): void {
  const attrs = [
    `${QUOTA_COOKIE_NAME}=${encodeURIComponent(quotaToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${QUOTA_COOKIE_MAX_AGE_SEC}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isSameOriginAllowed(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return true;
  // Custom non-simple headers already trigger CORS preflight and cannot be sent by naive cross-origin forms
  if (
    typeof req.headers['x-decksurgeon-quota'] === 'string' ||
    typeof req.headers['x-requested-with'] === 'string'
  ) {
    return true;
  }
  const forwardedHost = req.headers['x-forwarded-host'];
  const expectedHost =
    (typeof forwardedHost === 'string' ? forwardedHost.split(',')[0].trim() : '') ||
    (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
  if (!expectedHost) return true;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

export interface CreateDeckSurgeonAppOptions {
  quotaLedgerPath?: string;
  gatedMode?: boolean;
  freeTeardownLimit?: number;
  nowFn?: () => number;
  readyOpTtlMs?: number;
  committedReportTtlMs?: number;
  committedTombstoneTtlMs?: number;
  reservationTtlMs?: number;
  serveFrontend?: 'auto' | 'static' | 'none';
  /**
   * Optional provider override used exclusively by automated local/browser tests
   * when invoking `createDeckSurgeonApp(...)` directly without a live Gemini API key.
   */
  generateAuditRaw?: (params: {
    assetTitle: string;
    targetIcp: string;
    assetType: AssetType;
    primaryGoal: PrimaryGoal;
    analysisDepth: AnalysisDepth;
    slides: AssetSlide[];
    strictRetryHint: string;
    signal: AbortSignal;
  }) => Promise<string>;
}

export async function createDeckSurgeonApp(options?: CreateDeckSurgeonAppOptions) {
  const app = express();

  const effectiveGatedMode = () =>
    options?.gatedMode !== undefined ? options.gatedMode : isServerGatedMode();
  const effectiveFreeLimit = () =>
    options?.freeTeardownLimit !== undefined ? options.freeTeardownLimit : getFreeTeardownLimit();

  const quotaLedgerPath = loadProjectQuotaConfig(__dirname, {
    explicitLedgerPath: options?.quotaLedgerPath,
  });

  const quotaStore = new DurableQuotaStore(quotaLedgerPath, {
    maxClients: MAX_QUOTA_CLIENTS,
    reservationTtlMs: options?.reservationTtlMs ?? AUDIT_TIMEOUT_MS + 15_000,
    readyOpTtlMs: options?.readyOpTtlMs,
    committedReportTtlMs: options?.committedReportTtlMs,
    committedTombstoneTtlMs: options?.committedTombstoneTtlMs,
    nowFn: options?.nowFn,
  });

  let persistedQuotaSecretHex: string;
  let quotaStoreAvailable = true;
  try {
    persistedQuotaSecretHex = await quotaStore.ensureInitialized();
  } catch (err) {
    if (effectiveGatedMode()) {
      throw err;
    }
    quotaStoreAvailable = false;
    console.warn(
      '[DECKSURGEON] Optional quota ledger path unavailable in un-gated mode; using ephemeral signing secret:',
      err instanceof Error ? err.message : String(err)
    );
    persistedQuotaSecretHex = crypto.randomBytes(32).toString('hex');
  }

  const tokenSecret = crypto
    .createHash('sha256')
    .update(process.env.PRO_ACCESS_CODE ?? '')
    .update(persistedQuotaSecretHex)
    .digest();

  function signPayload(payloadB64: string): string {
    return crypto.createHmac('sha256', tokenSecret).update(payloadB64).digest('base64url');
  }

  function safeEqualStrings(a: string, b: string): boolean {
    const hashA = crypto.createHash('sha256').update(a).digest();
    const hashB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  const planSecret = process.env.DECKSURGEON_PLAN_SECRET ?? '';
  const configured = Buffer.byteLength(planSecret) >= 32;
  // Existing free-audit trials require explicit operator opt-in. A request
  // header or a missing/expired paid credential never enables lab mode.
  const allowTrial = Boolean(options?.generateAuditRaw) ||
    (process.env.DECKSURGEON_ALLOW_FREE_LIVE === 'true' && effectiveGatedMode());
  const paidGrant = (req: Request) => readGrant(
    req.headers.authorization?.replace(/^Bearer /, '') ?? '', planSecret
  );

  async function generate(req: Request, kind: PaidAction, op: string, attempt: 1 | 2,
    contents: GenerateContentParameters['contents'], system: string,
    config: NonNullable<GenerateContentParameters['config']>, signal: AbortSignal) {
    const grant = paidGrant(req);
    if (!grant && !(allowTrial && kind === 'audit' && !req.headers.authorization))
      throw new PlanLimitError(402, 'Activate a paid pass for live AI. Saved reports and PDF exports remain available.');
    if (grant && (!quotaStoreAvailable || !(options?.quotaLedgerPath || path.isAbsolute(process.env.DECKSURGEON_QUOTA_STORE_PATH ?? ''))))
      throw new PlanLimitError(503, 'Configure the paid ledger on persistent storage before running a paid audit.');
    if (grant && attempt === 1 && await quotaStore.paidUsage(grant, kind) >= allowance(grant))
      throw new PlanLimitError(402, 'Your allowance for this paid period has been used.');
    const ai = createAiClient();
    const count = await ai.models.countTokens({ model: MODEL_NAME, contents, config: { abortSignal: signal } });
    checkInput(kind, count.totalTokens, system, config.responseSchema);
    signal.throwIfAborted();
    if (grant) {
      const state = await quotaStore.reservePaidAttempt(grant, kind, op, attempt);
      if (state !== 'ok') throw new PlanLimitError(state === 'duplicate' ? 409 : 402,
        state === 'duplicate' ? 'This operation already started. Open the existing report or start a new operation.' :
        'Paid period expired or its usage limit was reached. Your saved reports remain available.');
    }
    const response = await ai.models.generateContent({
      model: MODEL_NAME, contents,
      config: { ...config, systemInstruction: system, maxOutputTokens: paidLimits[kind].output, abortSignal: signal },
    });
    const usage = response.usageMetadata;
    if (grant && usage?.promptTokenCount != null && usage.totalTokenCount != null) {
      const output = Math.max(usage.totalTokenCount - usage.promptTokenCount,
        (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0));
      await quotaStore.recordPaidUsage(grant, kind, op, attempt, usage.promptTokenCount, output);
    }
    return response.text ?? '';
  }

  function mintQuotaToken(clientId: string): string {
    const payload = Buffer.from(JSON.stringify({ cid: clientId }), 'utf8').toString('base64url');
    return `${payload}.${signPayload(payload)}`;
  }

  function verifyQuotaTokenString(rawToken: string | undefined): { clientId: string; quotaToken: string } | null {
    if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
    const [payloadB64, sig] = rawToken.split('.');
    if (!payloadB64 || !sig || !safeEqualStrings(sig, signPayload(payloadB64))) {
      return null;
    }
    try {
      const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        cid?: string;
      };
      if (typeof decoded.cid === 'string' && decoded.cid.length >= 8) {
        return { clientId: decoded.cid, quotaToken: rawToken };
      }
    } catch {
      return null;
    }
    return null;
  }

  function resolveQuotaIdentity(req: Request): { clientId: string; quotaToken: string } {
    const headerToken = req.headers['x-decksurgeon-quota'];
    const verifiedHeader = verifyQuotaTokenString(
      typeof headerToken === 'string' ? headerToken.trim() : undefined
    );
    if (verifiedHeader) {
      return verifiedHeader;
    }

    const cookies = parseCookies(req.headers.cookie);
    const verifiedCookie = verifyQuotaTokenString(cookies[QUOTA_COOKIE_NAME]);
    if (verifiedCookie) {
      return verifiedCookie;
    }

    const clientId = `cli_${crypto.randomBytes(12).toString('hex')}`;
    return { clientId, quotaToken: mintQuotaToken(clientId) };
  }

  async function buildGateStatus(
    req: Request,
    existingIdentity?: { clientId: string; quotaToken: string },
    knownUsed?: number
  ) {
    const identity = existingIdentity ?? resolveQuotaIdentity(req);
    const proConfigured = configured;
    const grant = paidGrant(req);
    const proUnlocked = Boolean(grant);
    const gatedMode = effectiveGatedMode();
    const freeTeardownLimit = effectiveFreeLimit();
    let freeTeardownsUsed = knownUsed ?? 0;
    if (knownUsed === undefined) {
      if (gatedMode) {
        const usage = await quotaStore.getUsage(identity.clientId);
        freeTeardownsUsed = usage.used;
      } else {
        try {
          const usage = await quotaStore.getUsage(identity.clientId);
          freeTeardownsUsed = usage.used;
        } catch {
          freeTeardownsUsed = 0;
        }
      }
    }
    return {
      gatedMode: gatedMode || !allowTrial || proUnlocked,
      proConfigured,
      proUnlocked,
      freeTeardownsUsed: grant ? await quotaStore.paidUsage(grant, 'audit') : freeTeardownsUsed,
      freeTeardownLimit: grant ? allowance(grant) : allowTrial ? freeTeardownLimit : 0,
      quotaToken: identity.quotaToken,
      reportRetentionDays: quotaStore.getCommittedReportRetentionDays(),
    };
  }

  app.use(express.json({ limit: '20mb' }));

  // Translate Express body-parser size / JSON syntax errors into clean structured JSON responses
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number; message?: string };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      res.status(413).json({
        error:
          'Audit payload exceeds the 18 MB transport limit. Remove a few heavy slides or use lower-resolution screenshots and try again.',
        retryable: false,
      });
      return;
    }
    if (err instanceof SyntaxError && bodyErr?.status === 400) {
      res.status(400).json({
        error: 'Malformed JSON request payload.',
        retryable: false,
      });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: MODEL_NAME });
  });

  app.get('/api/gate-status', async (req, res) => {
    try {
      const identity = resolveQuotaIdentity(req);
      setQuotaCookie(req, res, identity.quotaToken);
      res.json(await buildGateStatus(req, identity));
    } catch (err) {
      if (err instanceof QuotaPersistenceError) {
        res.status(503).json({
          error: `Quota ledger unavailable: ${err.message}`,
          retryable: true,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to determine gate status.', retryable: true });
    }
  });

  app.get('/api/pro-status', (req, res) => {
    res.json({ configured, unlocked: Boolean(paidGrant(req)), gatedMode: !allowTrial || effectiveGatedMode() });
  });

  app.post('/api/unlock-pro', async (req, res) => {
    const token = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const grant = readGrant(token, planSecret);
    if (!grant) {
      res.status(configured ? 401 : 503).json({ unlocked: false, proConfigured: configured,
        error: configured ? 'Invalid or expired paid pass.' : 'Paid access has not been configured.' });
      return;
    }
    try {
      const used = await quotaStore.paidUsage(grant, 'audit');
      res.json({ unlocked: true, proConfigured: true, token, limit: allowance(grant), used });
    } catch {
      res.status(503).json({ unlocked: false, error: 'The paid usage ledger is unavailable. Please retry.' });
    }
  });

  const VALID_OP_ID = /^[A-Za-z0-9_-]{8,80}$/;

  function parseOperationId(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return VALID_OP_ID.test(trimmed) ? trimmed : null;
  }

  app.get('/api/audit/pending', async (req, res) => {
    try {
      const quotaIdentity = resolveQuotaIdentity(req);
      setQuotaCookie(req, res, quotaIdentity.quotaToken);
      const operations = quotaStoreAvailable
        ? await quotaStore.listRecoverableOperations(quotaIdentity.clientId)
        : [];
      const gateStatus = await buildGateStatus(req, quotaIdentity);
      res.json({
        operations,
        retentionDays: quotaStore.getCommittedReportRetentionDays(),
        gateStatus,
      });
    } catch (err) {
      if (err instanceof QuotaPersistenceError) {
        res.status(503).json({
          error: `Quota ledger persistence error: ${err.message}`,
          retryable: true,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to list pending audit operations.', retryable: true });
    }
  });

  app.post('/api/audit/claim', async (req, res) => {
    if (!isSameOriginAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin request rejected.', retryable: false });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawOperationId = typeof body.operationId === 'string' ? body.operationId.trim() : '';
      const operationId = parseOperationId(body.operationId);
      if (!operationId) {
        res.status(400).json({
          ...(rawOperationId ? { operationId: rawOperationId } : {}),
          terminal: 'invalid_request',
          error: 'Valid operationId is required.',
          retryable: false,
        });
        return;
      }
      const quotaIdentity = resolveQuotaIdentity(req);
      setQuotaCookie(req, res, quotaIdentity.quotaToken);
      const result = await quotaStore.claimOperation({
        clientId: quotaIdentity.clientId,
        operationId,
      });
      const gateStatus = await buildGateStatus(req, quotaIdentity, result.used);

      if (result.status === 'committed') {
        res.json({
          operationId,
          report: result.report,
          model: result.model ?? MODEL_NAME,
          alreadyCommitted: result.alreadyCommitted,
          gateStatus,
        });
        return;
      }
      if (result.status === 'aborted') {
        res.status(409).json({
          operationId,
          terminal: 'aborted',
          aborted: true,
          error: 'Audit operation was aborted before commit.',
          retryable: false,
          gateStatus,
        });
        return;
      }
      if (result.status === 'running') {
        res.status(409).json({
          operationId,
          running: true,
          error: 'Audit operation is still in progress.',
          retryable: true,
          gateStatus,
        });
        return;
      }
      res.status(404).json({
        operationId,
        terminal: 'not_found',
        error: 'Audit operation not found or expired.',
        retryable: false,
        gateStatus,
      });
    } catch (err) {
      if (err instanceof QuotaPersistenceError) {
        res.status(503).json({
          error: `Quota ledger persistence error: ${err.message}`,
          retryable: true,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to claim audit operation.', retryable: true });
    }
  });

  app.post('/api/audit/cancel', async (req, res) => {
    if (!isSameOriginAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin request rejected.', retryable: false });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawOperationId = typeof body.operationId === 'string' ? body.operationId.trim() : '';
      const operationId = parseOperationId(body.operationId);
      if (!operationId) {
        res.status(400).json({
          ...(rawOperationId ? { operationId: rawOperationId } : {}),
          terminal: 'invalid_request',
          error: 'Valid operationId is required.',
          retryable: false,
        });
        return;
      }
      const quotaIdentity = resolveQuotaIdentity(req);
      setQuotaCookie(req, res, quotaIdentity.quotaToken);
      if (!quotaStoreAvailable && !effectiveGatedMode()) {
        res.json({
          ok: true,
          aborted: true,
          alreadyCommitted: false,
          operationId,
          gateStatus: await buildGateStatus(req, quotaIdentity, 0),
        });
        return;
      }
      const result = await quotaStore.cancelOperation({
        clientId: quotaIdentity.clientId,
        operationId,
      });
      const gateStatus = await buildGateStatus(req, quotaIdentity, result.used);
      res.json({
        ok: true,
        aborted: result.aborted,
        alreadyCommitted: result.alreadyCommitted,
        operationId,
        report: result.alreadyCommitted ? result.report : undefined,
        model: result.alreadyCommitted ? result.model ?? MODEL_NAME : undefined,
        gateStatus,
      });
    } catch (err) {
      if (err instanceof QuotaPersistenceError) {
        res.status(503).json({
          error: `Quota ledger persistence error: ${err.message}`,
          retryable: true,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to cancel audit operation.', retryable: true });
    }
  });

  app.post('/api/audit/ack-saved', async (req, res) => {
    if (!isSameOriginAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin request rejected.', retryable: false });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const operationId = parseOperationId(body.operationId);
      if (!operationId) {
        res.status(400).json({ error: 'Valid operationId is required.', retryable: false });
        return;
      }
      const quotaIdentity = resolveQuotaIdentity(req);
      setQuotaCookie(req, res, quotaIdentity.quotaToken);
      if (quotaStoreAvailable) {
        await quotaStore.ackOperationSaved({
          clientId: quotaIdentity.clientId,
          operationId,
        });
      }
      res.json({ ok: true, operationId });
    } catch {
      res.status(200).json({ ok: false });
    }
  });

  const inFlightAuditOps = new Map<string, Promise<void>>();

  app.post('/api/audit', async (req, res) => {
    const lifecycle = bindRequestLifecycle(req, res, AUDIT_TIMEOUT_MS);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const opId = parseOperationId(body?.operationId) ?? `op_${crypto.randomBytes(10).toString('hex')}`;
    const twoPhase = req.headers['x-decksurgeon-two-phase'] === '1';
    const requestIdentity = resolveQuotaIdentity(req);
    let trackedClientId: string | null = null;
    let operationFinalized = false;
    let resolveInFlightOp: (() => void) | null = null;
    let inFlightKey: string | null = null;

    if (!isSameOriginAllowed(req)) {
      lifecycle.cleanup();
      res.status(403).json({ error: 'Cross-origin request rejected.', retryable: false });
      return;
    }

    try {
      const quotaIdentity = requestIdentity;
      setQuotaCookie(req, res, quotaIdentity.quotaToken);
      const gatedMode = effectiveGatedMode();
      const proUnlocked = Boolean(paidGrant(req));
      const freeLimit = effectiveFreeLimit();
      const isGatedRequest = gatedMode && !proUnlocked;
      const shouldTrackOperation = isGatedRequest || proUnlocked || (twoPhase && quotaStoreAvailable);

      const rawPayloadBytes = Buffer.byteLength(JSON.stringify(req.body ?? {}), 'utf8');
      if (rawPayloadBytes > MAX_AUDIT_PAYLOAD_BYTES) {
        res.status(413).json({
          error:
            'Audit payload exceeds the 18 MB transport limit. Remove a few heavy slides or compress screenshots and try again.',
          retryable: false,
        });
        return;
      }

      const assetTitle = sanitizePlainText(body?.assetTitle, '', 120);
      const targetIcp = sanitizePlainText(body?.targetIcp, '', 200);
      const assetType = VALID_ASSET_TYPES.has(body?.assetType as AssetType)
        ? (body.assetType as AssetType)
        : 'landing_page';
      const primaryGoal = VALID_GOALS.has(body?.primaryGoal as PrimaryGoal)
        ? (body.primaryGoal as PrimaryGoal)
        : 'book_demos';
      const analysisDepth = VALID_DEPTHS.has(body?.analysisDepth as AnalysisDepth)
        ? (body.analysisDepth as AnalysisDepth)
        : 'standard';
      const parentAuditId =
        typeof body?.parentAuditId === 'string' && body.parentAuditId.trim()
          ? body.parentAuditId.trim().slice(0, 80)
          : null;

      if (!assetTitle || !targetIcp) {
        res.status(400).json({
          error: 'Asset Title and Target ICP are required.',
          retryable: false,
        });
        return;
      }

      const rawSlides = Array.isArray(body?.slides) ? body.slides : [];
      if (rawSlides.length === 0 || rawSlides.length > 20) {
        res.status(400).json({
          error: 'Between 1 and 20 slides/sections are required.',
          retryable: false,
        });
        return;
      }

      const slides: AssetSlide[] = [];
      for (let i = 0; i < rawSlides.length; i++) {
        const s = rawSlides[i] as Record<string, unknown>;
        let imageDataUrl: string | null = null;
        if (typeof s?.imageDataUrl === 'string' && s.imageDataUrl.length > 0) {
          if (!isValidRasterDataUrl(s.imageDataUrl)) {
            res.status(400).json({
              error: `Slide ${i + 1} has an invalid or unsupported raster image.`,
              retryable: false,
            });
            return;
          }
          if (s.imageDataUrl.startsWith('data:image/png;base64,')) {
            const pngBytes = new Uint8Array(
              Buffer.from(s.imageDataUrl.slice('data:image/png;base64,'.length), 'base64')
            );
            const detailed = validateRasterBinaryPayloadDetailed(pngBytes, 'png', pngBytes.length);
            if (!detailed.dims) {
              res.status(400).json({
                error: `Slide ${i + 1} has a corrupted PNG image.`,
                retryable: false,
              });
              return;
            }
            if (detailed.deferredLargePng) {
              const streamOk = await validateLargePngStreamAsync(pngBytes);
              if (!streamOk) {
                res.status(400).json({
                  error: `Slide ${i + 1} has a corrupted or unverifiable large PNG pixel stream.`,
                  retryable: false,
                });
                return;
              }
            }
          }
          imageDataUrl = s.imageDataUrl;
        }
        const extractedText = sanitizePlainText(s?.extractedText, '', MAX_RAW_COPY_CHARS);
        if (!imageDataUrl && extractedText.trim().length === 0) {
          res.status(400).json({
            error: `Slide ${i + 1} has neither an image nor extracted copy. Remove empty slides before running an audit.`,
            retryable: false,
          });
          return;
        }
        slides.push({
          index: i,
          label: sanitizePlainText(s?.label, `Slide ${i + 1}`, 80),
          imageDataUrl,
          naturalWidth: typeof s?.naturalWidth === 'number' ? s.naturalWidth : null,
          naturalHeight: typeof s?.naturalHeight === 'number' ? s.naturalHeight : null,
          extractedText,
          wordCount: countWords(extractedText),
        });
      }

      // Resolve existing operationId FIRST (before checking aggregate quota capacity for new work)
      // so retrying a ready/committed operation at the final credit replays cleanly without 402,
      // and retrying a still-running operation never triggers a second provider invocation.
      if (shouldTrackOperation) {
        const opKey = `${quotaIdentity.clientId}:${opId}`;
        let begin = await quotaStore.beginOperation({
          clientId: quotaIdentity.clientId,
          operationId: opId,
          gated: isGatedRequest,
          limit: freeLimit,
          assetTitle,
        });

        // If the same operationId is actively running on this worker, wait for it to settle
        // (respecting client disconnect/timeout) and re-check its terminal state once.
        if (begin.status === 'in_progress') {
          const existingInFlight = inFlightAuditOps.get(opKey);
          if (existingInFlight) {
            await Promise.race([
              existingInFlight,
              new Promise<void>((resolve) => {
                if (lifecycle.signal.aborted) {
                  resolve();
                  return;
                }
                lifecycle.signal.addEventListener('abort', () => resolve(), { once: true });
              }),
            ]);
            if (lifecycle.isDisconnected() || res.writableEnded) return;
            begin = await quotaStore.beginOperation({
              clientId: quotaIdentity.clientId,
              operationId: opId,
              gated: isGatedRequest,
              limit: freeLimit,
              assetTitle,
            });
          }
        }

        if (begin.status === 'in_progress') {
          res.status(409).json({
            inProgress: true,
            running: true,
            operationId: opId,
            error: 'Audit operation is already running on the server. Retrying shortly.',
            retryable: true,
            gateStatus: await buildGateStatus(req, quotaIdentity, begin.used),
          });
          return;
        }
        if (begin.status === 'aborted') {
          res.status(409).json({
            operationId: opId,
            terminal: 'aborted',
            aborted: true,
            error: 'Audit operation was aborted.',
            retryable: false,
            gateStatus: await buildGateStatus(req, quotaIdentity, begin.used),
          });
          return;
        }
        if (begin.status === 'committed') {
          operationFinalized = true;
          res.json({
            operationId: opId,
            alreadyCommitted: true,
            report: begin.report,
            model: begin.model ?? MODEL_NAME,
            gateStatus: await buildGateStatus(req, quotaIdentity, begin.used),
          });
          return;
        }
        if (begin.status === 'ready') {
          operationFinalized = true;
          if (twoPhase) {
            res.json({
              ready: true,
              operationId: opId,
              model: begin.model ?? MODEL_NAME,
              gateStatus: await buildGateStatus(req, quotaIdentity, begin.used),
            });
          } else {
            const claimed = await quotaStore.claimOperation({
              clientId: quotaIdentity.clientId,
              operationId: opId,
            });
            res.json({
              operationId: opId,
              report: claimed.report,
              model: claimed.model ?? MODEL_NAME,
              gateStatus: await buildGateStatus(req, quotaIdentity, claimed.used),
            });
          }
          return;
        }
        if (!begin.allowed || begin.status === 'limit_reached') {
          res.status(402).json({
            error:
              begin.used >= freeLimit
                ? `Free tier limit reached (${begin.used}/${freeLimit} live teardowns used). Unlock DECKSURGEON Pro to continue.`
                : `Free tier quota is currently reserved by an in-flight teardown (${begin.used}/${freeLimit} used, ${begin.reserved} in flight). Wait for it to finish or unlock DECKSURGEON Pro.`,
            limitReached: true,
            retryable: false,
            gateStatus: await buildGateStatus(req, quotaIdentity, begin.used),
          });
          return;
        }

        // Only the winning owner of a fresh `'running'` transition tracks and releases this op
        trackedClientId = quotaIdentity.clientId;
        inFlightKey = opKey;
        const opPromise = new Promise<void>((resolve) => {
          resolveInFlightOp = resolve;
        });
        inFlightAuditOps.set(opKey, opPromise);
      }

      const runGeminiAudit = async (strictRetryHint = '') => {
        if (options?.generateAuditRaw) {
          return options.generateAuditRaw({
            assetTitle,
            targetIcp,
            assetType,
            primaryGoal,
            analysisDepth,
            slides,
            strictRetryHint,
            signal: lifecycle.signal,
          });
        }
        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];

        const pinRangeText =
          analysisDepth === 'deep_forensic'
            ? '14 to 24 pins (Deep Forensic exhaustive sweep across all slides)'
            : '8 to 14 pins (Standard high-impact forensic sweep, heaviest on Slide 0)';

        parts.push({
          text: [
            `AUDIT CALIBRATION BRIEF:`,
            `- Asset Title: ${assetTitle}`,
            `- Asset Format: ${assetType}`,
            `- Target Buyer / Investor ICP: ${targetIcp}`,
            `- Primary Conversion Goal: ${primaryGoal}`,
            `- Analysis Depth: ${analysisDepth} -> Generate ${pinRangeText}`,
            `- Total Slides/Sections: ${slides.length} (indexed 0 to ${slides.length - 1})`,
            '',
            `Inspect every slide below (both visual layout AND extracted/pasted copy). Remember: NO polite grade inflation (mediocre pages score 30-55/100), exact deduction arithmetic across ALL 3 personas, 8-24 pins distributed across actual slides, copy-paste-ready surgicalFix strings, at least 4 multi-angle rewrites (3 distinct ranked angles each), complete blinkTestVerdict, and exactly 7 descending objections.`,
          ].join('\n'),
        });

        for (const slide of slides) {
          const textBlock =
            slide.extractedText.trim().length > 0
              ? slide.extractedText
              : '[Image-only slide: inspect visual pixels directly for all text, layout, charts, and claims]';
          parts.push({
            text: `\n--- SLIDE INDEX ${slide.index} | LABEL: ${slide.label} (${slide.wordCount} words) ---\nEXTRACTED TEXT:\n${textBlock}`,
          });
          if (slide.imageDataUrl) {
            const parsedImg = parseDataUrlParts(slide.imageDataUrl);
            if (parsedImg) {
              parts.push({ inlineData: parsedImg });
            }
          }
        }

        const callParts = strictRetryHint
          ? [...parts, { text: `\nIMPORTANT RETRY DIRECTIVE: ${strictRetryHint}` }]
          : parts;
        return generate(req, 'audit', opId, strictRetryHint ? 2 : 1, { parts: callParts }, FULL_AUDIT_SYSTEM_INSTRUCTION, {
          responseMimeType: 'application/json', responseSchema: FULL_AUDIT_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: analysisDepth === 'deep_forensic' ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM },
        }, lifecycle.signal);
      };

      const parseAndValidate = (rawText: string) => {
        const parsedJson = JSON.parse(stripMarkdownCodeFences(rawText));
        return postProcessAuditOutput(parsedJson, {
          parentAuditId,
          assetTitle,
          assetType,
          targetIcp,
          primaryGoal,
          analysisDepth,
          slides,
          isDemo: false,
          enforceCoverage: true,
        });
      };

      const firstRaw = await runGeminiAudit();
      if (lifecycle.isDisconnected()) return;

      let report;
      try {
        report = parseAndValidate(firstRaw);
      } catch (firstErr) {
        if (lifecycle.isDisconnected() || lifecycle.isTimedOut()) {
          throw firstErr;
        }
        const firstReason = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const depthRequirement =
          analysisDepth === 'deep_forensic'
            ? `14 to 24 pins with AT LEAST 1 pin on EVERY SINGLE slide (indices 0 through ${slides.length - 1})`
            : '8 to 14 pins';
        const retryRaw = await runGeminiAudit(
          `Your previous response failed strict forensic validation (${firstReason}). Return ONLY raw valid JSON matching the exact schema with all 3 complete persona scorecards (exact deduction math, valid deduction objects only, no null entries), ${depthRequirement} covering all 3 personas (cfo, visitor, copywriter) and distributed across actual slides, at least 4 rewrites with 3 distinct ranked angles (direct_response_proof, pain_mechanism, contrarian_wedge), a complete blinkTestVerdict (with slide-0-only topConfusionPinIds), and 7 ranked objections.`
        );
        if (lifecycle.isDisconnected()) return;
        try {
          report = parseAndValidate(retryRaw);
        } catch (secondErr) {
          const { status, message, retryable } = extractErrorMessage(secondErr, {
            validationFailure: true,
          });
          if (!lifecycle.isDisconnected() && !res.writableEnded) {
            res.status(status).json({ error: message, retryable });
          }
          return;
        }
      }

      if (!lifecycle.isDisconnected() && !res.writableEnded) {
        if (twoPhase && trackedClientId) {
          // Two-phase handshake: stage validated report as 'ready' WITHOUT charging quota yet.
          // Quota is incremented ONLY when the client explicitly commits via POST /api/audit/claim.
          const readyRes = await quotaStore.markOperationReady({
            clientId: trackedClientId,
            operationId: opId,
            report,
            model: MODEL_NAME,
            assetTitle,
          });
          operationFinalized = true;
          if (readyRes.status === 'aborted') {
            res.status(409).json({
              operationId: opId,
              terminal: 'aborted',
              aborted: true,
              error: 'Audit operation was aborted before completion.',
              retryable: false,
              gateStatus: await buildGateStatus(req, quotaIdentity, readyRes.used),
            });
            return;
          }
          res.json({
            ready: true,
            operationId: opId,
            model: MODEL_NAME,
            gateStatus: await buildGateStatus(req, quotaIdentity, readyRes.used),
          });
          return;
        }

        let committedUsed: number | undefined;
        if (trackedClientId) {
          const commitRes = await quotaStore.commitSinglePhaseOperation({
            clientId: trackedClientId,
            operationId: opId,
            report,
            model: MODEL_NAME,
            assetTitle,
          });
          operationFinalized = true;
          if (commitRes.status === 'aborted') {
            res.status(409).json({
              operationId: opId,
              terminal: 'aborted',
              aborted: true,
              error: 'Audit operation was aborted.',
              retryable: false,
              gateStatus: await buildGateStatus(req, quotaIdentity, commitRes.used),
            });
            return;
          }
          committedUsed = commitRes.used;
        }
        res.json({
          operationId: opId,
          report,
          model: MODEL_NAME,
          gateStatus: await buildGateStatus(req, quotaIdentity, committedUsed),
        });
      }
    } catch (err) {
      if (lifecycle.isDisconnected() || res.writableEnded) return;
      if (err instanceof PlanLimitError && err.status === 402) {
        const gateStatus = await buildGateStatus(req, requestIdentity).catch(() => undefined);
        res.status(402).json({ error: err.message, limitReached: true, retryable: false, gateStatus });
        return;
      }
      if (err instanceof QuotaPersistenceError) {
        res.status(503).json({
          error: `Quota ledger persistence error: ${err.message}`,
          retryable: true,
        });
        return;
      }
      const { status, message, retryable } = extractErrorMessage(err, {
        timedOut: lifecycle.isTimedOut(),
      });
      res.status(status).json({ error: message, retryable });
    } finally {
      if (trackedClientId && !operationFinalized) {
        try {
          await quotaStore.failRunningOperation({
            clientId: trackedClientId,
            operationId: opId,
          });
        } catch (releaseErr) {
          console.error(
            '[DECKSURGEON] Failed to release running audit operation:',
            releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
          );
        }
      }
      if (inFlightKey) {
        inFlightAuditOps.delete(inFlightKey);
      }
      const finishInFlight = resolveInFlightOp as (() => void) | null;
      if (finishInFlight) {
        finishInFlight();
      }
      lifecycle.cleanup();
    }
  });

  app.post('/api/reroll', async (req, res) => {
    const lifecycle = bindRequestLifecycle(req, res, REROLL_TIMEOUT_MS);

    try {
      const body = req.body as Record<string, unknown>;
      const assetTitle = sanitizePlainText(body?.assetTitle, 'Asset', 120);
      const targetIcp = sanitizePlainText(body?.targetIcp, 'B2B Buyer', 200);
      const primaryGoal = sanitizePlainText(body?.primaryGoal, 'book_demos', 40);
      const slotType = sanitizePlainText(body?.slotType, 'custom', 30);
      const blockLabel = sanitizePlainText(body?.blockLabel, 'Copy Block', 64);
      const originalCopy = sanitizePlainText(body?.originalCopy, '', 700);
      const whyItBleeds = sanitizePlainText(body?.whyItBleeds, '', 400);
      const customDirection = sanitizePlainText(body?.customDirection, '', 300);
      const currentAngles = Array.isArray(body?.currentAngles) ? body.currentAngles : [];

      if (!originalCopy || !customDirection) {
        res.status(400).json({
          error: 'Original copy and custom direction are required.',
          retryable: false,
        });
        return;
      }

      const rerollId = parseOperationId(body.operationId) ?? crypto.randomUUID();
      const prompt = [
        `ASSET CONTEXT:`,
        `- Title: ${assetTitle}`,
        `- Target ICP: ${targetIcp}`,
        `- Primary Goal: ${primaryGoal}`,
        `- Block Slot: ${slotType} (${blockLabel})`,
        '',
        `ORIGINAL BLEEDING COPY:`,
        originalCopy,
        '',
        `WHY IT BLEEDS:`,
        whyItBleeds,
        '',
        `PREVIOUS 3 ANGLES (DO NOT RECYCLE PHRASING):`,
        JSON.stringify(currentAngles),
        '',
        `USER'S CUSTOM DIRECTION (OBEY STRICTLY):`,
        customDirection,
      ].join('\n');

      const runReroll = async (retryHint = '') => {
        const contents = retryHint ? prompt + '\nIMPORTANT RETRY DIRECTIVE: ' + retryHint : prompt;
        return generate(req, 'reroll', rerollId, retryHint ? 2 : 1, contents, REROLL_SYSTEM_INSTRUCTION, {
          responseMimeType: 'application/json', responseSchema: REROLL_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        }, lifecycle.signal);
      };

      const parseAndValidateAngles = (rawText: string) => {
        const parsed = JSON.parse(stripMarkdownCodeFences(rawText)) as {
          angles?: unknown;
        };
        return validateRewriteAngles(parsed?.angles, originalCopy, {
          previousAngles: currentAngles,
        });
      };

      const firstRaw = await runReroll();
      if (lifecycle.isDisconnected()) return;

      let angles;
      try {
        angles = parseAndValidateAngles(firstRaw);
      } catch (firstErr) {
        if (lifecycle.isDisconnected() || lifecycle.isTimedOut()) {
          throw firstErr;
        }
        const firstReason = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const retryRaw = await runReroll(
          `Your previous response failed rewrite validation (${firstReason}). Return ONLY valid JSON with an "angles" array containing exactly 3 distinct, non-empty rewrite angles with explicit angleIds (direct_response_proof, pain_mechanism, contrarian_wedge) and distinct ranks 1, 2, 3 that obey the custom direction and DO NOT recycle wording from the previous angles or original copy.`
        );
        if (lifecycle.isDisconnected()) return;
        try {
          angles = parseAndValidateAngles(retryRaw);
        } catch (secondErr) {
          const { status, message, retryable } = extractErrorMessage(secondErr, {
            validationFailure: true,
          });
          if (!lifecycle.isDisconnected() && !res.writableEnded) {
            res.status(status).json({ error: message, retryable });
          }
          return;
        }
      }

      if (!lifecycle.isDisconnected() && !res.writableEnded) {
        res.json({ angles });
      }
    } catch (err) {
      if (lifecycle.isDisconnected() || res.writableEnded) return;
      const { status, message, retryable } = extractErrorMessage(err, {
        timedOut: lifecycle.isTimedOut(),
      });
      res.status(status).json({ error: message, retryable });
    } finally {
      lifecycle.cleanup();
    }
  });

  const serveMode = options?.serveFrontend ?? 'auto';
  const distDir = path.resolve(__dirname, 'dist');
  const isProd =
    serveMode === 'static' ||
    (serveMode === 'auto' && process.env.NODE_ENV === 'production' && fs.existsSync(distDir));

  if (serveMode !== 'none') {
    if (isProd) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  return { app, quotaStore };
}

async function startServer() {
  const { app } = await createDeckSurgeonApp({ serveFrontend: 'auto' });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DECKSURGEON server listening on http://0.0.0.0:${PORT}`);
  });
}

const isMainEntry =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isMainEntry) {
  startServer().catch((err) => {
    console.error('Failed to start DECKSURGEON server:', err);
    process.exit(1);
  });
}
