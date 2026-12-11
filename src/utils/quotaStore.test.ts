import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  applyFaultyMigrationRepair,
  DEFAULT_COMMITTED_REPORT_TTL_MS,
  DEFAULT_OPERATION_TTL_MS,
  DurableQuotaStore,
  inventoryFaultyMigrationRepair,
  isUsablePersistedReportPayload,
  loadProjectEnv,
  loadProjectQuotaConfig,
  QuotaPersistenceError,
  resolveDefaultQuotaLedgerPath,
} from './quotaStore.ts';
import { isUsableAuditReportPayload } from './operationRecovery.ts';
import { buildFlowSyncDemoReport } from '../data/demos.ts';
import { createDeckSurgeonApp } from '../../server.ts';

function buildValidAuditReportFixture(overrides: { id: string; assetTitle?: string; compositeScore?: number }) {
  const base = buildFlowSyncDemoReport({ skipImages: true });
  return {
    ...base,
    id: overrides.id,
    isDemo: false,
    assetTitle: overrides.assetTitle ?? base.assetTitle,
    compositeScore: overrides.compositeScore ?? base.compositeScore,
  };
}

test('Defect 7: DurableQuotaStore synchronizes reservations, commits, releases, and restarts across concurrent worker processes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-quota-test-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');
  const workerScriptPath = path.join(tmpDir, 'worker.mjs');

  try {
    const store = new DurableQuotaStore(ledgerPath);
    const secretA = await store.ensureInitialized();
    assert.match(secretA, /^[0-9a-f]{64}$/);

    // Spawn 3 independent OS Node processes attempting 2 reservations each (6 total) against limit = 2
    const workerCode = `
      import { DurableQuotaStore } from ${JSON.stringify(path.resolve('src/utils/quotaStore.ts'))};
      const [ledgerPath, clientId, workerId, limitStr] = process.argv.slice(2);
      const limit = Number(limitStr);
      const store = new DurableQuotaStore(ledgerPath);
      const results = [];
      for (let i = 0; i < 2; i++) {
        const opId = \`\${workerId}_op_\${i}\`;
        const res = await store.reserve(clientId, opId, limit);
        results.push({ opId, allowed: res.allowed, used: res.used, reserved: res.reserved });
      }
      process.stdout.write(JSON.stringify(results));
    `;
    fs.writeFileSync(workerScriptPath, workerCode, 'utf8');

    const runWorker = (workerId: string) =>
      new Promise<Array<{ opId: string; allowed: boolean }>>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [workerScriptPath, ledgerPath, 'cli_shared_client_123456', workerId, '2'],
          { stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => {
          stdout += d.toString();
        });
        child.stderr.on('data', (d) => {
          stderr += d.toString();
        });
        child.on('exit', (code) => {
          if (code !== 0) {
            reject(new Error(`Worker ${workerId} exited with ${code}: ${stderr}`));
            return;
          }
          resolve(JSON.parse(stdout));
        });
      });

    const allWorkerResults = (
      await Promise.all([runWorker('w1'), runWorker('w2'), runWorker('w3')])
    ).flat();

    const allowedOps = allWorkerResults.filter((r) => r.allowed);
    const deniedOps = allWorkerResults.filter((r) => !r.allowed);
    assert.equal(allowedOps.length, 2, 'Exactly 2 reservations must succeed across all 3 workers');
    assert.equal(deniedOps.length, 4, 'Remaining 4 concurrent attempts must be denied');

    // Release 1 reservation -> another worker can now reserve 1 slot
    const released = await store.release('cli_shared_client_123456', allowedOps[0].opId);
    assert.equal(released, true);

    const postRelease = await store.reserve('cli_shared_client_123456', 'w4_op_replacement', 2);
    assert.equal(postRelease.allowed, true);

    // Commit both active reservations -> verify durable persistence across a fresh store instance (simulated restart)
    const c1 = await store.commit('cli_shared_client_123456', allowedOps[1].opId);
    const c2 = await store.commit('cli_shared_client_123456', 'w4_op_replacement');
    assert.equal(c1.committed, true);
    assert.equal(c2.committed, true);
    assert.equal(c2.used, 2);

    // Re-committing an already committed opId must be a no-op
    const cDup = await store.commit('cli_shared_client_123456', 'w4_op_replacement');
    assert.equal(cDup.committed, false);
    assert.equal(cDup.used, 2);

    // Fresh store instance (simulated process restart) reads identical secret and usage = 2
    const restartedStore = new DurableQuotaStore(ledgerPath);
    const secretB = await restartedStore.ensureInitialized();
    assert.equal(secretB, secretA);
    const usageAfterRestart = await restartedStore.getUsage('cli_shared_client_123456');
    assert.equal(usageAfterRestart.used, 2);
    assert.equal(usageAfterRestart.reserved, 0);

    const afterLimit = await restartedStore.reserve('cli_shared_client_123456', 'post_limit_op', 2);
    assert.equal(afterLimit.allowed, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Defect 7: DurableQuotaStore surfaces QuotaPersistenceError instead of swallowing write failures', async () => {
  // Using an existing regular file as a parent directory guarantees mkdir/open fails reliably
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-quota-err-'));
  const blockingFile = path.join(tmpDir, 'not-a-directory');
  fs.writeFileSync(blockingFile, 'blocker', 'utf8');
  const impossibleLedgerPath = path.join(blockingFile, 'ledger.json');

  try {
    const brokenStore = new DurableQuotaStore(impossibleLedgerPath);
    await assert.rejects(
      () => brokenStore.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    await assert.rejects(
      () => brokenStore.reserve('cli_error_test_1234', 'op_1', 3),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Defect 1: Two-phase operation lifecycle guarantees aborted ready op charges 0 credits, claim commits exactly once, and cancel after claim returns committed report', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-twophase-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');

  try {
    const store = new DurableQuotaStore(ledgerPath);
    await store.ensureInitialized();
    const clientA = 'cli_twophase_alpha_1111';
    const clientB = 'cli_twophase_beta_2222';

    // Phase 1: begin -> markOperationReady -> cancel BEFORE claim => 0 credits spent!
    const opAbort = 'op_abort_before_claim_1';
    const begin1 = await store.beginOperation({
      clientId: clientA,
      operationId: opAbort,
      gated: true,
      limit: 2,
    });
    assert.equal(begin1.allowed, true);
    assert.equal(begin1.status, 'running');
    assert.equal(begin1.used, 0);
    assert.equal(begin1.reserved, 1);

    const stagedReport1 = buildValidAuditReportFixture({
      id: 'audit-aborted-1',
      assetTitle: 'Aborted Staged Deck',
      compositeScore: 42,
    });
    const ready1 = await store.markOperationReady({
      clientId: clientA,
      operationId: opAbort,
      report: stagedReport1,
      model: 'gemini-3.1-pro-preview',
    });
    assert.equal(ready1.status, 'ready');
    assert.equal(ready1.used, 0);
    assert.equal((await store.getUsage(clientA)).used, 0, 'Ready operation must NOT have spent a credit yet');

    // Cross-client cancel must NOT affect clientA's reservation (server-side ownership isolation)
    await store.cancelOperation({ clientId: clientB, operationId: opAbort });
    assert.equal((await store.getUsage(clientA)).reserved, 1);

    // Owner cancels while ready (simulating held HTTP 200 delivery + Abort click)
    const cancel1 = await store.cancelOperation({ clientId: clientA, operationId: opAbort });
    assert.equal(cancel1.aborted, true);
    assert.equal(cancel1.alreadyCommitted, false);
    assert.equal(cancel1.used, 0);
    assert.equal((await store.getUsage(clientA)).used, 0);
    assert.equal((await store.getUsage(clientA)).reserved, 0);

    // Attempting to claim the aborted op later must be refused (no free ride)
    const claimAborted = await store.claimOperation({ clientId: clientA, operationId: opAbort });
    assert.equal(claimAborted.status, 'aborted');
    assert.equal(claimAborted.report, undefined);
    assert.equal((await store.getUsage(clientA)).used, 0);

    // Phase 2: begin -> markOperationReady -> claim => commits 1 credit, idempotent re-claim, cancel after commit recovers report!
    const opCommit = 'op_commit_claim_2';
    const begin2 = await store.beginOperation({
      clientId: clientA,
      operationId: opCommit,
      gated: true,
      limit: 2,
    });
    assert.equal(begin2.allowed, true);
    const stagedReport2 = buildValidAuditReportFixture({
      id: 'audit-committed-2',
      assetTitle: 'Committed Staged Deck',
      compositeScore: 39,
    });
    await store.markOperationReady({
      clientId: clientA,
      operationId: opCommit,
      report: stagedReport2,
      model: 'gemini-3.1-pro-preview',
    });

    // Cross-client claim must be denied
    const wrongClaim = await store.claimOperation({ clientId: clientB, operationId: opCommit });
    assert.equal(wrongClaim.status, 'not_found');
    assert.equal(wrongClaim.report, undefined);

    // First claim commits exactly 1 credit and returns the report
    const claim1 = await store.claimOperation({ clientId: clientA, operationId: opCommit });
    assert.equal(claim1.status, 'committed');
    assert.equal(claim1.alreadyCommitted, false);
    assert.equal(claim1.used, 1);
    assert.deepEqual(claim1.report, stagedReport2);

    // Duplicate claim (e.g., after reload) returns the SAME committed report with used STILL === 1
    const claim2 = await store.claimOperation({ clientId: clientA, operationId: opCommit });
    assert.equal(claim2.status, 'committed');
    assert.equal(claim2.alreadyCommitted, true);
    assert.equal(claim2.used, 1);
    assert.deepEqual(claim2.report, stagedReport2);

    // Cancel after commit must NOT falsely abort; returns alreadyCommitted: true + report
    const cancelAfterCommit = await store.cancelOperation({
      clientId: clientA,
      operationId: opCommit,
    });
    assert.equal(cancelAfterCommit.alreadyCommitted, true);
    assert.equal(cancelAfterCommit.aborted, false);
    assert.equal(cancelAfterCommit.used, 1);
    assert.deepEqual(cancelAfterCommit.report, stagedReport2);

    // Ack saved removes the cached report file while preserving durable usage === 1
    await store.ackOperationSaved({ clientId: clientA, operationId: opCommit });
    assert.equal((await store.getUsage(clientA)).used, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Defect 7: DurableQuotaStore enforces kernel-backed exclusive locks (paused live writer never loses ownership, SIGKILL releases cleanly) and TTL client retention', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-sqlite-lock-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');

  try {
    // 1. Live unexpired clients must NEVER be LRU-evicted to reset their quota
    const strictCapStore = new DurableQuotaStore(ledgerPath, {
      maxClients: 2,
      usageTtlMs: 60_000,
    });
    await strictCapStore.ensureInitialized();

    const r1 = await strictCapStore.reserve('cli_live_one_1111', 'op_1', 2);
    assert.equal(r1.allowed, true);
    await strictCapStore.commit('cli_live_one_1111', 'op_1');

    const r2 = await strictCapStore.reserve('cli_live_two_2222', 'op_2', 2);
    assert.equal(r2.allowed, true);
    await strictCapStore.commit('cli_live_two_2222', 'op_2');

    // A 3rd distinct client while both existing clients are live & unexpired MUST fail closed
    await assert.rejects(
      () => strictCapStore.reserve('cli_live_three_3333', 'op_3', 2),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    assert.equal((await strictCapStore.getUsage('cli_live_one_1111')).used, 1);
    strictCapStore.close();

    // 2. Expired entries older than usageTtlMs ARE pruned so capacity recovers cleanly
    const shortTtlStore = new DurableQuotaStore(ledgerPath, {
      maxClients: 2,
      usageTtlMs: 1, // 1ms TTL
    });
    await new Promise((r) => setTimeout(r, 15));
    const r3 = await shortTtlStore.reserve('cli_live_three_3333', 'op_3_after_ttl', 2);
    assert.equal(r3.allowed, true);
    shortTtlStore.close();

    // 3. Paused live writer holding BEGIN IMMEDIATE NEVER loses its lock to another worker;
    // contender with short timeout fails closed with QuotaPersistenceError instead of stealing!
    const holderScript = path.join(tmpDir, 'holder.mjs');
    fs.writeFileSync(
      holderScript,
      `
      import { DatabaseSync } from 'node:sqlite';
      const [dbPath, mode] = process.argv.slice(2);
      const db = new DatabaseSync(dbPath);
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
      db.exec('BEGIN IMMEDIATE;');
      db.prepare('INSERT OR REPLACE INTO usage (client_id, used, updated_at) VALUES (?, ?, ?)').run(
        'cli_paused_writer_9999',
        mode === 'commit' ? 7 : 99,
        Date.now()
      );
      process.stdout.write('LOCKED\\n');
      setTimeout(() => {
        if (mode === 'commit') {
          db.exec('COMMIT;');
        }
        db.close();
        process.exit(0);
      }, 900);
      `,
      'utf8'
    );

    const dbPath = strictCapStore.getDatabasePath();
    const holder = spawn(process.execPath, [holderScript, dbPath, 'commit'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      holder.stdout.on('data', (d) => {
        if (d.toString().includes('LOCKED')) resolve();
      });
      holder.on('error', reject);
      holder.on('exit', (code) => {
        if (code !== 0) reject(new Error(`holder exited early: ${code}`));
      });
    });

    // While live holder is paused inside BEGIN IMMEDIATE, a contender with short busyTimeoutMs MUST NOT steal the lock
    const impatientContender = new DurableQuotaStore(ledgerPath, { busyTimeoutMs: 180 });
    await assert.rejects(
      () => impatientContender.reserve('cli_contender_1111', 'op_steal', 5),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    impatientContender.close();

    // Wait for the live holder to finish committing its transaction
    await new Promise<void>((resolve, reject) => {
      holder.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`holder exit ${code}`))));
    });

    // Verify holder's committed write was preserved intact
    const postHolder = new DurableQuotaStore(ledgerPath);
    assert.equal((await postHolder.getUsage('cli_paused_writer_9999')).used, 7);
    postHolder.close();

    // 4. SIGKILL of a writer holding BEGIN IMMEDIATE releases OS kernel lock immediately & rolls back cleanly
    const doomed = spawn(process.execPath, [holderScript, dbPath, 'crash'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      doomed.stdout.on('data', (d) => {
        if (d.toString().includes('LOCKED')) resolve();
      });
      doomed.on('error', reject);
    });
    doomed.kill('SIGKILL');
    await new Promise<void>((resolve) => doomed.on('exit', () => resolve()));

    const afterCrash = new DurableQuotaStore(ledgerPath, { busyTimeoutMs: 2000 });
    // Rolled back uncommitted 99 -> still 7!
    assert.equal((await afterCrash.getUsage('cli_paused_writer_9999')).used, 7);
    const resAfterCrash = await afterCrash.reserve('cli_after_crash_1111', 'op_clean', 2);
    assert.equal(resAfterCrash.allowed, true);
    afterCrash.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Defect 4: beginOperation resolves existing operationId before quota cap (no false 402 at final credit) and blocks duplicate running invocations', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-idempotent-op-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');

  try {
    const store = new DurableQuotaStore(ledgerPath);
    await store.ensureInitialized();
    const client = 'cli_final_credit_12345';

    // Spend credit 1 of 2
    const op1 = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_one_1111',
      gated: true,
      limit: 2,
    });
    assert.equal(op1.status, 'running');
    const creditOneReport = buildValidAuditReportFixture({
      id: 'rep-1',
      assetTitle: 'Credit One Deck',
    });
    const creditTwoReport = buildValidAuditReportFixture({
      id: 'rep-2-ready',
      assetTitle: 'Credit Two Deck',
    });
    await store.markOperationReady({
      clientId: client,
      operationId: 'op_credit_one_1111',
      report: creditOneReport,
      model: 'gemini-3.1-pro-preview',
    });
    const claim1 = await store.claimOperation({
      clientId: client,
      operationId: 'op_credit_one_1111',
    });
    assert.equal(claim1.used, 1);

    // Begin credit 2 of 2 (final credit -> used=1, reserved=1, limit=2)
    const op2First = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_two_2222',
      gated: true,
      limit: 2,
    });
    assert.equal(op2First.status, 'running');
    assert.equal(op2First.allowed, true);
    assert.equal(op2First.used, 1);
    assert.equal(op2First.reserved, 1);

    // Concurrent retry of the SAME running operationId MUST return 'in_progress' (NOT start a 2nd provider run!)
    const op2DuplicateRunning = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_two_2222',
      gated: true,
      limit: 2,
    });
    assert.equal(op2DuplicateRunning.status, 'in_progress');
    assert.equal(op2DuplicateRunning.allowed, false);

    // A DIFFERENT operationId at final credit MUST still be rejected with limit_reached
    const op3Other = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_three_3333',
      gated: true,
      limit: 2,
    });
    assert.equal(op3Other.status, 'limit_reached');
    assert.equal(op3Other.allowed, false);

    // Stage op2 as ready (simulating response lost in transit at used=1, reserved=1, limit=2)
    await store.markOperationReady({
      clientId: client,
      operationId: 'op_credit_two_2222',
      report: creditTwoReport,
      model: 'gemini-3.1-pro-preview',
    });

    // Retrying beginOperation with the SAME ready operationId at the final credit MUST replay 'ready' (NOT limit_reached!)
    const op2RetryReady = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_two_2222',
      gated: true,
      limit: 2,
    });
    assert.equal(op2RetryReady.status, 'ready');
    assert.equal(op2RetryReady.allowed, true);
    assert.deepEqual(op2RetryReady.report, creditTwoReport);

    // Claiming op2 commits exactly 1 credit (used=2), and retrying beginOperation replays 'committed'
    const claim2 = await store.claimOperation({
      clientId: client,
      operationId: 'op_credit_two_2222',
    });
    assert.equal(claim2.used, 2);
    const op2RetryCommitted = await store.beginOperation({
      clientId: client,
      operationId: 'op_credit_two_2222',
      gated: true,
      limit: 2,
    });
    assert.equal(op2RetryCommitted.status, 'committed');
    assert.equal(op2RetryCommitted.allowed, true);
    assert.deepEqual(op2RetryCommitted.report, creditTwoReport);
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function expectedOpFileName(clientId: string, operationId: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${clientId}:${operationId}`)
    .digest('hex')
    .slice(0, 32);
  return `op_${hash}.json`;
}

function buildMinimalValidProviderJson(): string {
  const mkAngles = (tag: string) => [
    {
      rank: 1,
      angleId: 'direct_response_proof',
      angleLabel: 'Direct-Response Proof',
      rewrittenCopy: `${tag} — Cut RevOps sync time 82% in 15 minutes across 240 B2B teams.`,
      rationale: 'Anchors concrete buyer outcome and verifiable proof in under 5 seconds.',
    },
    {
      rank: 2,
      angleId: 'pain_mechanism',
      angleLabel: 'Pain-Mechanism',
      rewrittenCopy: `${tag} — Stop burning 11 hours/week fixing brittle Zapier webhooks.`,
      rationale: 'Calls out exact workflow bleed immediately.',
    },
    {
      rank: 3,
      angleId: 'contrarian_wedge',
      angleLabel: 'Contrarian Wedge',
      rewrittenCopy: `${tag} — Your RevOps team does not need another AI copilot.`,
      rationale: 'Breaks category fatigue with concrete risk-reversal proof.',
    },
  ];

  const mkObjections = () =>
    [88, 79, 72, 66, 58, 51, 44].map((kill, idx) => ({
      id: `OBJ-${idx + 1}`,
      rank: idx + 1,
      killProbabilityPct: kill,
      persona: idx % 3 === 0 ? 'cfo' : idx % 3 === 1 ? 'visitor' : 'copywriter',
      objectionTitle: `Objection #${idx + 1}: Salesforce & ROI Proof`,
      prospectInnerMonologue: `Will this break production or take 4 months to show payback (#${idx + 1})?`,
      faqAnswerBlock: `Read-only shadow mode runs in 12 minutes with rollback safety (#${idx + 1}).`,
      missingProofAsset: `SOC2 + 21-day payback benchmark sheet (#${idx + 1})`,
      riskReversalGuarantee: `14-day sandbox shadow pilot guarantee (#${idx + 1})`,
    }));

  return JSON.stringify({
    compositeScore: 44,
    verdictBand: 'SEVERE FRICTION',
    executiveSummary:
      'Strong technical foundation undermined by abstract hero framing and unquantified ROI proof.',
    blinkTestVerdict: {
      passed: false,
      whatIsItGuess: 'Some kind of autonomous enterprise synergy tool',
      whoIsItForGuess: 'Unclear modern teams',
      whyCareGuess: 'No quantified time-to-value or payback shown',
      coldVisitorVerdict: 'Fails 5-second clarity test because headline hides product category.',
      topConfusionPinIds: ['PIN-01', 'PIN-02'],
    },
    personas: {
      cfo: {
        score: 42,
        headlineVerdict: 'Missing ROI payback math',
        biggestDealbreaker: 'Unverified claims without customer benchmark',
        topWin: 'Focused single-page layout',
        deductions: [
          { rule: 'No payback model', pointsDeducted: 30 },
          { rule: 'Unverified social proof', pointsDeducted: 28 },
        ],
      },
      visitor: {
        score: 46,
        headlineVerdict: 'Abstract hero headline',
        biggestDealbreaker: 'Cannot tell category in 5 seconds',
        topWin: 'Clean typography',
        deductions: [
          { rule: '5-second clarity failure', pointsDeducted: 30 },
          { rule: 'Buzzword jargon', pointsDeducted: 24 },
        ],
      },
      copywriter: {
        score: 44,
        headlineVerdict: 'Dead Learn More CTA',
        biggestDealbreaker: 'Low-intent CTA suppresses high-intent clicks',
        topWin: 'Concise paragraph length',
        deductions: [
          { rule: 'Weak CTA', pointsDeducted: 30 },
          { rule: 'Passive headline verbs', pointsDeducted: 26 },
        ],
      },
    },
    pins: [
      {
        id: 'PIN-01',
        slideIndex: 0,
        x: 20,
        y: 22,
        persona: 'visitor',
        severity: 'bleed',
        category: '5-Second Clarity',
        title: 'Abstract Headline Obscures Core Category',
        quotedWeakText: 'Next-gen autonomous synergy platform',
        diagnosis: 'A cold buyer cannot tell whether this is an ERP, CRM, or workflow tool.',
        surgicalFix: 'State exact category, target buyer, and 15-minute outcome.',
        estimatedLiftPct: 24,
      },
      {
        id: 'PIN-02',
        slideIndex: 0,
        x: 34,
        y: 34,
        persona: 'copywriter',
        severity: 'clot',
        category: 'CTA Friction',
        title: 'Low-Intent CTA Fails High-Intent Buyers',
        quotedWeakText: 'Learn More',
        diagnosis: 'Vague CTA promises homework instead of a concrete product payoff.',
        surgicalFix: 'Use "See 15-Min Live Sync Demo" with zero-engineering reassurance.',
        estimatedLiftPct: 16,
      },
      {
        id: 'PIN-03',
        slideIndex: 0,
        x: 48,
        y: 44,
        persona: 'cfo',
        severity: 'bleed',
        category: 'Proof & Trust Deficit',
        title: 'Unverified Claims Lack Customer Proof',
        quotedWeakText: 'Trusted by innovative teams everywhere',
        diagnosis: 'Zero named metrics, payback period, or audited reliability figures.',
        surgicalFix: 'Insert verifiable payback window and customer cohort benchmark.',
        estimatedLiftPct: 19,
      },
      {
        id: 'PIN-04',
        slideIndex: 0,
        x: 62,
        y: 26,
        persona: 'cfo',
        severity: 'bleed',
        category: 'ROI Math',
        title: 'Missing Payback Period Math',
        quotedWeakText: 'for modern teams',
        diagnosis: 'No quantified hours saved or engineering replacement budget.',
        surgicalFix: 'Show 21-day median payback from replacing brittle webhooks.',
        estimatedLiftPct: 17,
      },
      {
        id: 'PIN-05',
        slideIndex: 0,
        x: 76,
        y: 38,
        persona: 'visitor',
        severity: 'clot',
        category: 'ICP Precision',
        title: 'Generic Audience Signal',
        quotedWeakText: 'modern teams',
        diagnosis: 'Does not call out VP of RevOps or Salesforce admins explicitly.',
        surgicalFix: 'Address B2B RevOps leaders managing Salesforce and Stripe.',
        estimatedLiftPct: 14,
      },
      {
        id: 'PIN-06',
        slideIndex: 0,
        x: 26,
        y: 62,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Differentiation',
        title: 'Buzzword-Heavy Positioning',
        quotedWeakText: 'autonomous synergy',
        diagnosis: 'Indistinguishable from every generic AI wrapper.',
        surgicalFix: 'Anchor deterministic replay and schema diffing safety.',
        estimatedLiftPct: 18,
      },
      {
        id: 'PIN-07',
        slideIndex: 0,
        x: 52,
        y: 72,
        persona: 'cfo',
        severity: 'clot',
        category: 'Security & Governance',
        title: 'No Production Rollback Assurance',
        quotedWeakText: 'platform',
        diagnosis: 'Enterprise buyers worry about corrupting live CRM fields.',
        surgicalFix: 'Lead with read-only sandbox shadow mode and SOC2 Type II.',
        estimatedLiftPct: 13,
      },
      {
        id: 'PIN-08',
        slideIndex: 0,
        x: 78,
        y: 74,
        persona: 'copywriter',
        severity: 'clot',
        category: 'Offer Specificity',
        title: 'No Time-To-Value Commitment',
        quotedWeakText: 'Learn More',
        diagnosis: 'Prospects expect a 6-week consulting engagement.',
        surgicalFix: 'Promise a live read-only shadow sync in 15 minutes.',
        estimatedLiftPct: 15,
      },
    ],
    rewrites: [
      {
        id: 'RW-01',
        slotType: 'headline',
        blockLabel: 'Hero Headline',
        linkedPinId: 'PIN-01',
        slideIndex: 0,
        originalCopy: 'Next-gen autonomous synergy platform for modern teams.',
        whyItBleeds: 'Buzzword framing fails the 5-second clarity test.',
        angles: mkAngles('Hero'),
      },
      {
        id: 'RW-02',
        slotType: 'subheadline',
        blockLabel: 'Hero Subheadline',
        linkedPinId: 'PIN-03',
        slideIndex: 0,
        originalCopy: 'Trusted by innovative teams everywhere.',
        whyItBleeds: 'Zero concrete buyer proof or benchmark.',
        angles: mkAngles('Subhead'),
      },
      {
        id: 'RW-03',
        slotType: 'value_bullets',
        blockLabel: 'Value Proof Bullets',
        linkedPinId: 'PIN-03',
        slideIndex: 0,
        originalCopy: 'Fast, secure, scalable workflows.',
        whyItBleeds: 'Generic undifferentiated claims.',
        angles: mkAngles('Bullets'),
      },
      {
        id: 'RW-04',
        slotType: 'cta',
        blockLabel: 'Primary CTA Strip',
        linkedPinId: 'PIN-02',
        slideIndex: 0,
        originalCopy: 'Learn More',
        whyItBleeds: 'Zero outcome clarity increases bounce rate.',
        angles: mkAngles('CTA'),
      },
    ],
    objections: mkObjections(),
  });
}

test('Verified Fix #1: Legacy JSON ledger (v2 numeric + v3 structured) upgrades atomically to SQLite preserving secret, usage, ready & committed ops', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-legacy-upgrade-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');
  const opsDir = `${ledgerPath}.ops`;
  fs.mkdirSync(opsDir, { recursive: true });

  try {
    const now = Date.now();
    const secretHex = 'a'.repeat(64);
    const clientA = 'cli_upgrade_alpha_1111';
    const clientB = 'cli_upgrade_beta_2222';
    const opReady = 'op_legacy_ready_1111';
    const opCommitted = 'op_legacy_committed_2222';

    const readyFile = expectedOpFileName(clientA, opReady);
    const committedFile = expectedOpFileName(clientA, opCommitted);
    const legacyReadyReport = buildValidAuditReportFixture({
      id: 'rep-legacy-ready',
      assetTitle: 'Legacy Ready Deck',
    });
    const legacyCommittedReport = buildValidAuditReportFixture({
      id: 'rep-legacy-committed',
      assetTitle: 'Legacy Paid Deck',
    });
    fs.writeFileSync(
      path.join(opsDir, readyFile),
      JSON.stringify(legacyReadyReport),
      'utf8'
    );
    fs.writeFileSync(
      path.join(opsDir, committedFile),
      JSON.stringify(legacyCommittedReport),
      'utf8'
    );

    const legacyJson = {
      version: 3,
      secretHex,
      usage: {
        [clientA]: { used: 1, updatedAt: now - 5_000 },
        [clientB]: 2, // legacy v2 numeric form
      },
      reservations: {
        [clientA]: {
          [opReady]: now + 60_000,
        },
      },
      operations: {
        [clientA]: {
          [opReady]: {
            state: 'ready',
            model: 'gemini-4-hydrogen',
            reportFile: readyFile,
            createdAt: now - 10_000,
            updatedAt: now - 8_000,
            expiresAt: now + 600_000,
            gated: true,
          },
          [opCommitted]: {
            state: 'committed',
            model: 'gemini-4-hydrogen',
            reportFile: committedFile,
            createdAt: now - 20_000,
            updatedAt: now - 15_000,
            expiresAt: now + 600_000,
            gated: true,
          },
        },
      },
    };
    fs.writeFileSync(ledgerPath, JSON.stringify(legacyJson), 'utf8');

    const store = new DurableQuotaStore(ledgerPath);
    const migratedSecret = await store.ensureInitialized();
    assert.equal(migratedSecret, secretHex, 'Signing secret must be preserved across upgrade');

    // Usage migrated for both v3 object and v2 numeric shapes
    assert.equal((await store.getUsage(clientA)).used, 1);
    assert.equal((await store.getUsage(clientB)).used, 2);

    // Re-claiming already-committed op returns paid report at 0 extra charge
    const paidReplay = await store.claimOperation({ clientId: clientA, operationId: opCommitted });
    assert.equal(paidReplay.status, 'committed');
    assert.equal(paidReplay.alreadyCommitted, true);
    assert.equal(paidReplay.used, 1);
    assert.deepEqual(paidReplay.report, legacyCommittedReport);

    // Claiming previously ready op charges exactly 1 credit (1 -> 2)
    const readyClaim = await store.claimOperation({ clientId: clientA, operationId: opReady });
    assert.equal(readyClaim.status, 'committed');
    assert.equal(readyClaim.alreadyCommitted, false);
    assert.equal(readyClaim.used, 2);
    assert.deepEqual(readyClaim.report, legacyReadyReport);

    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Verified Fix #2: Corrupt or unsupported legacy JSON throws QuotaPersistenceError and rolls back cleanly before writing secret_hex', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-corrupt-legacy-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');

  try {
    // Case 1: Malformed JSON
    fs.writeFileSync(ledgerPath, '{ not valid json', 'utf8');
    const store1 = new DurableQuotaStore(ledgerPath);
    await assert.rejects(
      () => store1.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    store1.close();

    // Case 2: Unsupported version
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify({ version: 99, secretHex: 'b'.repeat(64), usage: {} }),
      'utf8'
    );
    const store2 = new DurableQuotaStore(ledgerPath);
    await assert.rejects(
      () => store2.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    store2.close();

    // Case 3: Negative usage count
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 3,
        secretHex: 'b'.repeat(64),
        usage: { cli_bad: { used: -1, updatedAt: Date.now() } },
      }),
      'utf8'
    );
    const store3 = new DurableQuotaStore(ledgerPath);
    await assert.rejects(
      () => store3.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    store3.close();

    // Confirm SQLite did NOT persist secret_hex or partial usage during failed attempts
    const dbCheck = new DatabaseSync(`${ledgerPath}.sqlite`, { readOnly: true });
    const secretRow = dbCheck.prepare("SELECT value FROM meta WHERE key = 'secret_hex'").get();
    const usageCount = (dbCheck.prepare('SELECT COUNT(*) AS cnt FROM usage').get() as { cnt: number }).cnt;
    dbCheck.close();
    assert.equal(secretRow, undefined, 'Failed migration must NOT write secret_hex');
    assert.equal(usageCount, 0, 'Failed migration must NOT leave partial usage rows');

    // After repairing legacy JSON, migration succeeds cleanly with exact secret and counts
    const repairedSecret = 'c'.repeat(64);
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 3,
        secretHex: repairedSecret,
        usage: { cli_repaired_1234: { used: 2, updatedAt: Date.now() } },
        reservations: {},
        operations: {},
        updatedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    const storeRepaired = new DurableQuotaStore(ledgerPath);
    assert.equal(await storeRepaired.ensureInitialized(), repairedSecret);
    assert.equal((await storeRepaired.getUsage('cli_repaired_1234')).used, 2);
    storeRepaired.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Priority 1: Faulty-migration inventory is read-only and repair restores missing paid ops idempotently without touching usage or reviving aborted ops (incl. CLI)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-repair-p1-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');
  const opsDir = `${ledgerPath}.ops`;
  fs.mkdirSync(opsDir, { recursive: true });

  try {
    const now = Date.now();
    const secretHex = 'd'.repeat(64);
    const clientA = 'cli_faulty_alpha_1111';

    const opRestorablePaid = 'op_dropped_paid_1111';
    const opAborted = 'op_legacy_aborted_2222';
    const opMissingFile = 'op_missing_payload_3333';
    const opConflict = 'op_state_conflict_4444';

    const paidFile = expectedOpFileName(clientA, opRestorablePaid);
    const missingFile = expectedOpFileName(clientA, opMissingFile);
    const conflictFile = expectedOpFileName(clientA, opConflict);
    const orphanFile = expectedOpFileName('cli_unknown_9999', 'op_orphan_9999');

    fs.writeFileSync(
      path.join(opsDir, paidFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'audit-restored-paid', assetTitle: 'Recovered Paid Audit' })),
      'utf8'
    );
    fs.writeFileSync(
      path.join(opsDir, conflictFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'audit-conflict', assetTitle: 'Conflict Audit' })),
      'utf8'
    );
    fs.writeFileSync(
      path.join(opsDir, orphanFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'audit-orphan', assetTitle: 'Orphan Audit' })),
      'utf8'
    );

    // 1. Seed a SQLite DB that simulates the earlier faulty migration:
    //    secret_hex + usage (used=2) migrated, but `opRestorablePaid` was dropped from `operations`,
    //    and `opConflict` is currently 'running' in SQLite while legacy JSON had 'committed'.
    const dbPath = `${ledgerPath}.sqlite`;
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE usage (client_id TEXT PRIMARY KEY, used INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE reservations (client_id TEXT NOT NULL, operation_id TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (client_id, operation_id));
      CREATE TABLE operations (
        client_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        state TEXT NOT NULL,
        model TEXT,
        report_file TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        gated INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (client_id, operation_id)
      );
    `);
    db.prepare("INSERT INTO meta (key, value) VALUES ('secret_hex', ?)").run(secretHex);
    db.prepare('INSERT INTO usage (client_id, used, updated_at) VALUES (?, ?, ?)').run(
      clientA,
      2,
      now - 10_000
    );
    db.prepare(
      `INSERT INTO operations (client_id, operation_id, state, model, report_file, created_at, updated_at, expires_at, gated)
       VALUES (?, ?, 'running', NULL, NULL, ?, ?, ?, 1)`
    ).run(clientA, opConflict, now - 5_000, now - 5_000, now + 60_000);
    db.close();

    // 2. Write the legacy JSON ledger that remained on disk alongside the faulty SQLite DB
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 3,
        secretHex,
        usage: { [clientA]: { used: 2, updatedAt: now - 10_000 } },
        reservations: {},
        updatedAt: new Date(now - 10_000).toISOString(),
        operations: {
          [clientA]: {
            [opRestorablePaid]: {
              state: 'committed',
              model: 'gemini-4-hydrogen',
              reportFile: paidFile,
              createdAt: now - 12_000,
              updatedAt: now - 10_000,
              expiresAt: now + 60_000,
              gated: true,
            },
            [opAborted]: {
              state: 'aborted',
              createdAt: now - 9_000,
              updatedAt: now - 9_000,
              expiresAt: now + 60_000,
              gated: true,
            },
            [opMissingFile]: {
              state: 'committed',
              model: 'gemini-4-hydrogen',
              reportFile: missingFile,
              createdAt: now - 8_000,
              updatedAt: now - 8_000,
              expiresAt: now + 60_000,
              gated: true,
            },
            [opConflict]: {
              state: 'committed',
              model: 'gemini-4-hydrogen',
              reportFile: conflictFile,
              createdAt: now - 7_000,
              updatedAt: now - 7_000,
              expiresAt: now + 60_000,
              gated: true,
            },
          },
        },
      }),
      'utf8'
    );

    // 3. Dry-run inventory MUST be read-only and classify every bucket accurately
    const dbBytesBefore = fs.readFileSync(dbPath);
    const inv = inventoryFaultyMigrationRepair(ledgerPath, { nowMs: now });
    assert.equal(inv.restorable.length, 1);
    assert.equal(inv.restorable[0].operationId, opRestorablePaid);
    assert.equal(inv.skippedAborted.length, 1);
    assert.equal(inv.skippedAborted[0].operationId, opAborted);
    assert.equal(inv.missingPayloads.length, 1);
    assert.equal(inv.missingPayloads[0].operationId, opMissingFile);
    assert.equal(inv.conflicts.length, 1);
    assert.equal(inv.conflicts[0].operationId, opConflict);
    assert.deepEqual(inv.orphanFiles, [orphanFile]);
    assert.deepEqual(fs.readFileSync(dbPath), dbBytesBefore, 'Read-only inventory must not mutate SQLite');

    // 4. Verify operator CLI --dry-run --json works cleanly
    const runCli = (args: string[]) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ['scripts/repair-quota-ledger.mjs', ...args], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => (stdout += d.toString()));
        child.stderr.on('data', (d) => (stderr += d.toString()));
        child.on('error', reject);
        child.on('exit', (code) => resolve({ code: code ?? 1, stdout, stderr }));
      });

    const dryCli = await runCli(['--ledger', ledgerPath, '--dry-run', '--json']);
    assert.equal(dryCli.code, 0, dryCli.stderr);
    const dryJson = JSON.parse(dryCli.stdout);
    assert.equal(dryJson.restorable.length, 1);
    assert.equal(dryJson.skippedAborted.length, 1);
    assert.equal(dryJson.missingPayloads.length, 1);

    // 5. Apply repair via CLI --apply --json -> restores ONLY opRestorablePaid, usage untouched
    const applyCli = await runCli(['--ledger', ledgerPath, '--apply', '--json']);
    assert.equal(applyCli.code, 0, applyCli.stderr);
    const applyJson = JSON.parse(applyCli.stdout);
    assert.equal(applyJson.restoredCount, 1);
    assert.equal(applyJson.usageModified, false);

    // 6. Second apply MUST be completely idempotent (0 restored)
    const secondApply = applyFaultyMigrationRepair(ledgerPath, { nowMs: now });
    assert.equal(secondApply.restoredCount, 0);
    assert.equal(secondApply.inventoryBefore.alreadyPresent.length, 1);

    // 7. Reclaiming recovered paid report returns it at 0 extra credits, and aborted op stays absent
    const store = new DurableQuotaStore(ledgerPath);
    assert.equal((await store.getUsage(clientA)).used, 2, 'Repair must never alter usage counts');
    const recovered = await store.claimOperation({ clientId: clientA, operationId: opRestorablePaid });
    assert.equal(recovered.status, 'committed');
    assert.equal(recovered.alreadyCommitted, true);
    assert.equal(recovered.used, 2);
    const recoveredReport = recovered.report as { id: string; assetTitle: string; pins: unknown[] };
    assert.equal(recoveredReport.id, 'audit-restored-paid');
    assert.equal(recoveredReport.assetTitle, 'Recovered Paid Audit');
    assert.ok(Array.isArray(recoveredReport.pins) && recoveredReport.pins.length > 0);
    const abortedLookup = await store.claimOperation({ clientId: clientA, operationId: opAborted });
    assert.equal(abortedLookup.status, 'not_found', 'Aborted legacy op must never be revived');
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Priority 2: Paid unacknowledged reports survive past 15-min reservation expiry (7-day retention) and recover via HttpOnly cookie + GET /api/audit/pending with owner isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-p2-retention-'));
  const ledgerPath = path.join(tmpDir, 'quota-ledger.json');
  let fakeNow = Date.UTC(2026, 11, 1, 12, 0, 0);

  let server: import('node:http').Server | null = null;
  try {
    // Part A: Direct DurableQuotaStore TTL separation proof with fake clock
    const store = new DurableQuotaStore(ledgerPath, { nowFn: () => fakeNow });
    await store.ensureInitialized();
    const clientUnit = 'cli_ttl_separation_1111';

    // Create 1 paid committed op and 1 unclaimed ready op at T=0
    await store.beginOperation({
      clientId: clientUnit,
      operationId: 'op_paid_long_ttl_1111',
      gated: true,
      limit: 3,
      assetTitle: 'Paid Deck',
    });
    const paidLongReport = buildValidAuditReportFixture({
      id: 'audit-paid-long',
      assetTitle: 'Paid Deck',
    });
    const readyShortReport = buildValidAuditReportFixture({
      id: 'audit-ready-short',
      assetTitle: 'Unclaimed Deck',
    });
    await store.markOperationReady({
      clientId: clientUnit,
      operationId: 'op_paid_long_ttl_1111',
      report: paidLongReport,
      model: 'gemini-4-hydrogen',
    });
    const paidClaim = await store.claimOperation({
      clientId: clientUnit,
      operationId: 'op_paid_long_ttl_1111',
    });
    assert.equal(paidClaim.used, 1);

    await store.beginOperation({
      clientId: clientUnit,
      operationId: 'op_ready_short_ttl_2222',
      gated: true,
      limit: 3,
      assetTitle: 'Unclaimed Deck',
    });
    await store.markOperationReady({
      clientId: clientUnit,
      operationId: 'op_ready_short_ttl_2222',
      report: readyShortReport,
      model: 'gemini-4-hydrogen',
    });

    // Advance clock past 15-min ready/reservation window (+15m 1s)
    fakeNow += DEFAULT_OPERATION_TTL_MS + 1_000;

    // Unclaimed ready op MUST expire cleanly, while paid committed report MUST survive!
    const expiredReady = await store.claimOperation({
      clientId: clientUnit,
      operationId: 'op_ready_short_ttl_2222',
    });
    assert.equal(expiredReady.status, 'not_found', 'Unclaimed ready op must expire after 15 minutes');

    const recoverableAfter15m = await store.listRecoverableOperations(clientUnit);
    assert.equal(recoverableAfter15m.length, 1);
    assert.equal(recoverableAfter15m[0].operationId, 'op_paid_long_ttl_1111');
    assert.equal(recoverableAfter15m[0].state, 'committed');
    assert.equal(recoverableAfter15m[0].hasReport, true);

    const paidAfter15m = await store.claimOperation({
      clientId: clientUnit,
      operationId: 'op_paid_long_ttl_1111',
    });
    assert.equal(paidAfter15m.status, 'committed');
    assert.equal(paidAfter15m.alreadyCommitted, true);
    assert.equal(paidAfter15m.used, 1);
    assert.deepEqual(paidAfter15m.report, paidLongReport);

    // Advance past 7-day committed report TTL -> paid cache finally prunes cleanly
    fakeNow += DEFAULT_COMMITTED_REPORT_TTL_MS + 1_000;
    const recoverableAfter7d = await store.listRecoverableOperations(clientUnit);
    assert.equal(recoverableAfter7d.length, 0);
    store.close();

    // Part B: Real HTTP Express server verifying HttpOnly ds_quota cookie + GET /api/audit/pending + owner isolation + CSRF check
    const httpLedgerPath = path.join(tmpDir, 'http-quota-ledger.json');
    let httpNow = Date.UTC(2026, 11, 2, 10, 0, 0);
    const { app, quotaStore } = await createDeckSurgeonApp({
      quotaLedgerPath: httpLedgerPath,
      gatedMode: true,
      freeTeardownLimit: 2,
      serveFrontend: 'none',
      nowFn: () => httpNow,
      generateAuditRaw: async () => buildMinimalValidProviderJson(),
    });

    server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // 1. Client A gets signed HttpOnly ds_quota cookie from /api/gate-status
    const gateResA = await fetch(`${baseUrl}/api/gate-status`);
    assert.equal(gateResA.status, 200);
    const setCookieA = gateResA.headers.get('set-cookie') ?? '';
    assert.match(setCookieA, /ds_quota=/);
    assert.match(setCookieA, /HttpOnly/i);
    const cookieHeaderA = setCookieA.split(';')[0];
    const gateBodyA = (await gateResA.json()) as {
      gatedMode: boolean;
      freeTeardownsUsed: number;
      reportRetentionDays: number;
    };
    assert.equal(gateBodyA.gatedMode, true);
    assert.equal(gateBodyA.freeTeardownsUsed, 0);
    assert.equal(gateBodyA.reportRetentionDays, 7);

    // 2. Client A runs two-phase audit + claim using ONLY the HttpOnly cookie (no x-decksurgeon-quota header!)
    const opId = 'op_cookie_only_recovery_01';
    const auditRes = await fetch(`${baseUrl}/api/audit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-DeckSurgeon-Two-Phase': '1',
        Cookie: cookieHeaderA,
      },
      body: JSON.stringify({
        operationId: opId,
        assetTitle: 'Cookie-Only Recovery Deck',
        targetIcp: 'VP of RevOps',
        assetType: 'raw_copy',
        primaryGoal: 'book_demos',
        analysisDepth: 'standard',
        slides: [
          {
            index: 0,
            label: 'Hero Section',
            extractedText:
              'Next-gen autonomous synergy platform for modern teams. Learn More. Trusted by innovative teams everywhere.',
          },
        ],
      }),
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { ready: boolean; operationId: string };
    assert.equal(auditJson.ready, true);
    assert.equal(auditJson.operationId, opId);

    const claimRes1 = await fetch(`${baseUrl}/api/audit/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeaderA,
      },
      body: JSON.stringify({ operationId: opId }),
    });
    assert.equal(claimRes1.status, 200);
    const claimJson1 = (await claimRes1.json()) as {
      report: { id: string; assetTitle: string };
      gateStatus: { freeTeardownsUsed: number };
      alreadyCommitted: boolean;
    };
    assert.equal(claimJson1.alreadyCommitted, false);
    assert.equal(claimJson1.gateStatus.freeTeardownsUsed, 1);
    assert.equal(claimJson1.report.assetTitle, 'Cookie-Only Recovery Deck');

    // 3. Advance clock +20 minutes (past 15-min reservation expiry) -> Client A discovers & recovers via cookie ONLY
    httpNow += 20 * 60 * 1000;
    const pendingResA = await fetch(`${baseUrl}/api/audit/pending`, {
      headers: { Cookie: cookieHeaderA },
    });
    assert.equal(pendingResA.status, 200);
    const pendingJsonA = (await pendingResA.json()) as {
      operations: Array<{ operationId: string; state: string; hasReport: boolean }>;
      retentionDays: number;
      gateStatus: { freeTeardownsUsed: number };
    };
    assert.equal(pendingJsonA.retentionDays, 7);
    assert.equal(pendingJsonA.gateStatus.freeTeardownsUsed, 1);
    assert.equal(pendingJsonA.operations.length, 1);
    assert.equal(pendingJsonA.operations[0].operationId, opId);
    assert.equal(pendingJsonA.operations[0].state, 'committed');
    assert.equal(pendingJsonA.operations[0].hasReport, true);

    const claimRes2 = await fetch(`${baseUrl}/api/audit/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeaderA,
      },
      body: JSON.stringify({ operationId: opId }),
    });
    assert.equal(claimRes2.status, 200);
    const claimJson2 = (await claimRes2.json()) as {
      report: { id: string; assetTitle: string };
      gateStatus: { freeTeardownsUsed: number };
      alreadyCommitted: boolean;
    };
    assert.equal(claimJson2.alreadyCommitted, true);
    assert.equal(claimJson2.gateStatus.freeTeardownsUsed, 1);
    assert.equal(claimJson2.report.id, claimJson1.report.id);

    // 4. Unrelated Client B MUST NOT see Client A's pending op and MUST get 404 on claim
    const gateResB = await fetch(`${baseUrl}/api/gate-status`);
    const cookieHeaderB = (gateResB.headers.get('set-cookie') ?? '').split(';')[0];
    assert.notEqual(cookieHeaderB, cookieHeaderA);

    const pendingResB = await fetch(`${baseUrl}/api/audit/pending`, {
      headers: { Cookie: cookieHeaderB },
    });
    assert.equal(pendingResB.status, 200);
    const pendingJsonB = (await pendingResB.json()) as { operations: unknown[] };
    assert.equal(pendingJsonB.operations.length, 0, 'Unrelated client must never see another owner pending ops');

    const stealRes = await fetch(`${baseUrl}/api/audit/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeaderB,
      },
      body: JSON.stringify({ operationId: opId }),
    });
    assert.equal(stealRes.status, 404, 'Unrelated client must get 404 when attempting to claim another owner op');

    // 5. Cross-origin CSRF guard blocks cookie-only POST from foreign Origin
    const csrfRes = await fetch(`${baseUrl}/api/audit/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeaderA,
        Origin: 'https://malicious.example',
      },
      body: JSON.stringify({ operationId: opId }),
    });
    assert.equal(csrfRes.status, 403, 'Cross-origin cookie-only POST must be blocked');

    quotaStore.close();
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D5: Strict legacy ledger validation rejects missing usage, missing secretHex, and unrecognized root objects; damaged SQLite meta.secret_hex is never silently overwritten', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d5-test-'));
  try {
    const validSecret = crypto.randomBytes(32).toString('hex');
    const badPayloads: Array<{ name: string; body: unknown }> = [
      { name: 'unrecognized_root', body: { foo: 'bar' } },
      { name: 'missing_usage', body: { version: 2, secretHex: validSecret, reservations: {}, operations: {} } },
      { name: 'missing_secretHex', body: { version: 2, usage: { cli_a: 1 }, reservations: {}, operations: {} } },
      { name: 'invalid_secretHex', body: { version: 2, secretHex: 'not_hex', usage: {}, reservations: {}, operations: {} } },
      { name: 'extra_unknown_top_key', body: { version: 2, secretHex: validSecret, usage: {}, bogus: 123 } },
    ];

    for (const tc of badPayloads) {
      const ledgerPath = path.join(tmpDir, `${tc.name}.json`);
      fs.writeFileSync(ledgerPath, JSON.stringify(tc.body), 'utf8');
      const store = new DurableQuotaStore(ledgerPath);
      await assert.rejects(
        () => store.ensureInitialized(),
        (err: unknown) => err instanceof QuotaPersistenceError,
        `Legacy payload "${tc.name}" must be rejected with QuotaPersistenceError`
      );
      // Verify 0 accounting rows were written to SQLite
      const sqlitePath = `${ledgerPath}.sqlite`;
      if (fs.existsSync(sqlitePath)) {
        const db = new DatabaseSync(sqlitePath, { readOnly: true });
        const usageCount = (db.prepare('SELECT COUNT(*) AS c FROM usage').get() as { c: number }).c;
        const opCount = (db.prepare('SELECT COUNT(*) AS c FROM operations').get() as { c: number }).c;
        db.close();
        assert.equal(usageCount, 0);
        assert.equal(opCount, 0);
      }
      store.close();
    }

    // Damaged meta.secret_hex in an existing SQLite DB must throw QuotaPersistenceError and NOT be overwritten
    const damagedLedgerPath = path.join(tmpDir, 'damaged-secret.json');
    const goodStore = new DurableQuotaStore(damagedLedgerPath);
    const originalSecret = await goodStore.ensureInitialized();
    await goodStore.reserve('cli_damaged_01', 'op_damaged_01', 2);
    await goodStore.commit('cli_damaged_01', 'op_damaged_01');
    goodStore.close();

    const dbCorrupt = new DatabaseSync(`${damagedLedgerPath}.sqlite`);
    dbCorrupt.prepare("UPDATE meta SET value = 'corrupt_short_key' WHERE key = 'secret_hex'").run();
    dbCorrupt.close();

    const reopenedCorrupt = new DurableQuotaStore(damagedLedgerPath);
    await assert.rejects(
      () => reopenedCorrupt.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    reopenedCorrupt.close();

    // Confirm damaged value was NOT silently replaced
    const dbCheck = new DatabaseSync(`${damagedLedgerPath}.sqlite`, { readOnly: true });
    const row = dbCheck.prepare("SELECT value FROM meta WHERE key = 'secret_hex'").get() as { value: string };
    dbCheck.close();
    assert.equal(row.value, 'corrupt_short_key');
    assert.notEqual(row.value, originalSecret);

    // Missing meta.secret_hex alongside existing accounting rows must also fail closed
    const dbMissing = new DatabaseSync(`${damagedLedgerPath}.sqlite`);
    dbMissing.prepare("DELETE FROM meta WHERE key = 'secret_hex'").run();
    dbMissing.close();

    const reopenedMissing = new DurableQuotaStore(damagedLedgerPath);
    await assert.rejects(
      () => reopenedMissing.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    reopenedMissing.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D6: Repair inventory & apply refuse mismatched signing keys with 0 SQLite writes; intact affected DB restores idempotently', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d6-test-'));
  try {
    const ledgerPath = path.join(tmpDir, 'mismatch-ledger.json');
    const sqlitePath = `${ledgerPath}.sqlite`;
    const opsDir = `${ledgerPath}.ops`;
    fs.mkdirSync(opsDir, { recursive: true });

    // Create a SQLite DB with Secret A
    const storeA = new DurableQuotaStore(ledgerPath);
    const secretA = await storeA.ensureInitialized();
    storeA.close();

    // Create a legacy JSON backup with a DIFFERENT Secret B and a restorable committed report
    const secretB = crypto.randomBytes(32).toString('hex');
    assert.notEqual(secretA, secretB);
    const reportFile = expectedOpFileName('cli_mismatch_01', 'op_mismatch_01');
    fs.writeFileSync(
      path.join(opsDir, reportFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'rep_mismatch_01', assetTitle: 'Mismatched Deck' })),
      'utf8'
    );
    const now = Date.now();
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 2,
        secretHex: secretB,
        usage: { cli_mismatch_01: 1 },
        reservations: {},
        operations: {
          cli_mismatch_01: {
            op_mismatch_01: {
              state: 'committed',
              gated: true,
              createdAt: now - 1000,
              updatedAt: now - 500,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              reportFile,
            },
          },
        },
      }),
      'utf8'
    );

    const inv = inventoryFaultyMigrationRepair(ledgerPath, { nowMs: now });
    assert.equal(inv.identityMismatch, true, 'Must flag identityMismatch when SQLite and legacy signing keys differ');
    assert.equal(inv.restorable.length, 0, 'Must emit 0 restorable candidates on signing-key mismatch');
    assert.ok(inv.conflicts.some((c) => /signing keys do not match/i.test(c.reason)));

    assert.throws(
      () => applyFaultyMigrationRepair(ledgerPath, { nowMs: now }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );

    // Confirm 0 rows written to SQLite
    const dbCheck = new DatabaseSync(sqlitePath, { readOnly: true });
    const count = (dbCheck.prepare('SELECT COUNT(*) AS c FROM operations').get() as { c: number }).c;
    dbCheck.close();
    assert.equal(count, 0, 'Refused mismatch apply must write 0 rows');

    // CLI --apply must exit non-zero on identity mismatch
    const cliCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.resolve('scripts/repair-quota-ledger.mjs'), '--ledger', ledgerPath, '--apply', '--json'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code ?? -1));
    });
    assert.notEqual(cliCode, 0, 'CLI --apply must exit non-zero on signing-key mismatch');

    // Intact affected fixture with matching secret and 2 dropped ops: first apply restores 2, second restores 0
    const intactPath = path.join(tmpDir, 'intact-ledger.json');
    const intactOpsDir = `${intactPath}.ops`;
    fs.mkdirSync(intactOpsDir, { recursive: true });
    const intactStore = new DurableQuotaStore(intactPath);
    const intactSecret = await intactStore.ensureInitialized();
    intactStore.close();

    const intactFile1 = expectedOpFileName('cli_intact_01', 'op_intact_1');
    const intactFile2 = expectedOpFileName('cli_intact_01', 'op_intact_2');
    fs.writeFileSync(
      path.join(intactOpsDir, intactFile1),
      JSON.stringify(buildValidAuditReportFixture({ id: 'r1', assetTitle: 'Intact Paid Deck' })),
      'utf8'
    );
    fs.writeFileSync(
      path.join(intactOpsDir, intactFile2),
      JSON.stringify(buildValidAuditReportFixture({ id: 'r2', assetTitle: 'Intact Ready Deck' })),
      'utf8'
    );
    fs.writeFileSync(
      intactPath,
      JSON.stringify({
        version: 2,
        secretHex: intactSecret,
        usage: { cli_intact_01: 2 },
        reservations: {},
        operations: {
          cli_intact_01: {
            op_intact_1: {
              state: 'committed',
              gated: true,
              createdAt: now - 2000,
              updatedAt: now - 1500,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              reportFile: intactFile1,
            },
            op_intact_2: {
              state: 'ready',
              gated: true,
              createdAt: now - 1000,
              updatedAt: now - 500,
              expiresAt: now + DEFAULT_OPERATION_TTL_MS,
              reportFile: intactFile2,
            },
          },
        },
      }),
      'utf8'
    );

    const firstApply = applyFaultyMigrationRepair(intactPath, { nowMs: now });
    assert.equal(firstApply.restoredCount, 2);
    const secondApply = applyFaultyMigrationRepair(intactPath, { nowMs: now });
    assert.equal(secondApply.restoredCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D7: Missing legacy committed payload fails fresh migration (while acknowledged tombstone succeeds), and repair inventory never classifies missing-file SQLite rows as alreadyPresent', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d7-test-'));
  try {
    const now = Date.now();
    const secretHex = crypto.randomBytes(32).toString('hex');

    // 1. Fresh migration with a missing paid report file MUST throw QuotaPersistenceError (never create null-body row)
    const missingFileLedger = path.join(tmpDir, 'missing-paid.json');
    fs.mkdirSync(`${missingFileLedger}.ops`, { recursive: true });
    const missingExpectedFile = expectedOpFileName('cli_paid_client_01', 'op_missing_paid_01');
    fs.writeFileSync(
      missingFileLedger,
      JSON.stringify({
        version: 2,
        secretHex,
        usage: { cli_paid_client_01: 1 },
        reservations: {},
        operations: {
          cli_paid_client_01: {
            op_missing_paid_01: {
              state: 'committed',
              gated: true,
              createdAt: now - 1000,
              updatedAt: now - 500,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              reportFile: missingExpectedFile, // intentionally missing on disk!
            },
          },
        },
      }),
      'utf8'
    );

    const failStore = new DurableQuotaStore(missingFileLedger);
    await assert.rejects(
      () => failStore.ensureInitialized(),
      (err: unknown) =>
        err instanceof QuotaPersistenceError && /missing|unreadable|payload/i.test(err.message),
      'Fresh migration must refuse missing paid report payload file instead of dropping body to null'
    );
    failStore.close();

    // 2. Genuine legacy acknowledged tombstone (reportFile: null) migrates cleanly with acknowledged_at set
    const tombstoneLedger = path.join(tmpDir, 'tombstone-paid.json');
    fs.writeFileSync(
      tombstoneLedger,
      JSON.stringify({
        version: 2,
        secretHex,
        usage: { cli_ack_client_01: 1 },
        reservations: {},
        operations: {
          cli_ack_client_01: {
            op_ack_tombstone_01: {
              state: 'committed',
              gated: true,
              createdAt: now - 2000,
              updatedAt: now - 1000,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              reportFile: null,
            },
          },
        },
      }),
      'utf8'
    );

    const okStore = new DurableQuotaStore(tombstoneLedger);
    await okStore.ensureInitialized();
    okStore.close();

    const dbTombstone = new DatabaseSync(`${tombstoneLedger}.sqlite`, { readOnly: true });
    const tombRow = dbTombstone
      .prepare('SELECT state, report_file, acknowledged_at FROM operations WHERE operation_id = ?')
      .get('op_ack_tombstone_01') as { state: string; report_file: string | null; acknowledged_at: number | null };
    dbTombstone.close();
    assert.equal(tombRow.state, 'committed');
    assert.equal(tombRow.report_file, null);
    assert.ok(typeof tombRow.acknowledged_at === 'number' && tombRow.acknowledged_at > 0);

    // 3. Repair inventory MUST report missing payload in `missingPayloads`, NOT `alreadyPresent`, when SQLite row already exists
    const brokenExistingLedger = path.join(tmpDir, 'existing-missing-file.json');
    fs.mkdirSync(`${brokenExistingLedger}.ops`, { recursive: true });
    const existingStore = new DurableQuotaStore(brokenExistingLedger);
    const existingSecret = await existingStore.ensureInitialized();
    await existingStore.beginOperation({
      clientId: 'cli_existing_01',
      operationId: 'op_vanished_file_01',
      gated: true,
      limit: 2,
    });
    await existingStore.markOperationReady({
      clientId: 'cli_existing_01',
      operationId: 'op_vanished_file_01',
      report: buildValidAuditReportFixture({ id: 'r_vanish', assetTitle: 'Vanished Payload Deck' }),
      model: 'gemini-3.1-pro-preview',
    });
    await existingStore.claimOperation({
      clientId: 'cli_existing_01',
      operationId: 'op_vanished_file_01',
    });
    existingStore.close();

    // Delete the .ops file on disk and create a matching legacy ledger referencing it
    const opsFiles = fs.readdirSync(`${brokenExistingLedger}.ops`).filter((f) => f.endsWith('.json'));
    assert.equal(opsFiles.length, 1);
    const vanishedFileName = opsFiles[0];
    fs.unlinkSync(path.join(`${brokenExistingLedger}.ops`, vanishedFileName));
    fs.writeFileSync(
      brokenExistingLedger,
      JSON.stringify({
        version: 2,
        secretHex: existingSecret,
        usage: { cli_existing_01: 1 },
        reservations: {},
        operations: {
          cli_existing_01: {
            op_vanished_file_01: {
              state: 'committed',
              gated: true,
              createdAt: now - 1000,
              updatedAt: now - 500,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              reportFile: vanishedFileName,
            },
          },
        },
      }),
      'utf8'
    );

    const inv = inventoryFaultyMigrationRepair(brokenExistingLedger, { nowMs: now });
    assert.equal(
      inv.alreadyPresent.some((item) => item.operationId === 'op_vanished_file_01'),
      false,
      'Missing payload row must NEVER be misclassified as alreadyPresent'
    );
    assert.ok(
      inv.missingPayloads.some((m) => m.operationId === 'op_vanished_file_01'),
      'Missing payload row must appear in missingPayloads'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D9: resolveDefaultQuotaLedgerPath and repair-quota-ledger CLI default to DECKSURGEON_QUOTA_STORE_PATH and os.tmpdir()/decksurgeon-quota-ledger.json', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d9-test-'));
  try {
    // Default without env var matches os.tmpdir()/decksurgeon-quota-ledger.json
    assert.equal(
      resolveDefaultQuotaLedgerPath({}),
      path.join(os.tmpdir(), 'decksurgeon-quota-ledger.json')
    );

    // Explicit DECKSURGEON_QUOTA_STORE_PATH wins
    const customLedger = path.join(tmpDir, 'custom-store-ledger.json');
    assert.equal(
      resolveDefaultQuotaLedgerPath({ DECKSURGEON_QUOTA_STORE_PATH: customLedger }),
      path.resolve(customLedger)
    );

    // Seed a valid store at customLedger and invoke repair CLI WITHOUT --ledger, using only DECKSURGEON_QUOTA_STORE_PATH
    const store = new DurableQuotaStore(customLedger);
    await store.ensureInitialized();
    store.close();

    const cliOut = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.resolve('scripts/repair-quota-ledger.mjs'), '--dry-run', '--json'],
        {
          env: {
            ...process.env,
            DECKSURGEON_QUOTA_STORE_PATH: customLedger,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });

    assert.equal(cliOut.code, 0, `CLI exited with ${cliOut.code}: ${cliOut.stderr}`);
    const parsed = JSON.parse(cliOut.stdout) as { ledgerPath: string; dbPath: string };
    assert.equal(parsed.ledgerPath, path.resolve(customLedger));
    assert.equal(parsed.dbPath, `${path.resolve(customLedger)}.sqlite`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D5: Real Dec 2 v3 ledger with top-level updatedAt migrates and repairs cleanly, while v3 stripped of operations or reservations fails closed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d5-historical-'));
  try {
    const now = Date.now();
    const secretHex = 'e'.repeat(64);
    const clientId = 'cli_dec2_historical_01';
    const opPaid = 'op_dec2_paid_01';
    const opReady = 'op_dec2_ready_02';
    const paidFile = expectedOpFileName(clientId, opPaid);
    const readyFile = expectedOpFileName(clientId, opReady);

    // 1. Authentic Dec 2 v3 shape with top-level ISO `updatedAt` migrates cleanly
    const authenticLedger = path.join(tmpDir, 'dec2-authentic.json');
    const authenticOpsDir = `${authenticLedger}.ops`;
    fs.mkdirSync(authenticOpsDir, { recursive: true });
    fs.writeFileSync(
      path.join(authenticOpsDir, paidFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'rep_dec2_paid', assetTitle: 'Dec 2 Paid Deck' })),
      'utf8'
    );
    fs.writeFileSync(
      path.join(authenticOpsDir, readyFile),
      JSON.stringify(buildValidAuditReportFixture({ id: 'rep_dec2_ready', assetTitle: 'Dec 2 Ready Deck' })),
      'utf8'
    );
    const authenticPayload = {
      version: 3,
      secretHex,
      usage: { [clientId]: { used: 1, updatedAt: now - 5_000 } },
      reservations: { [clientId]: { [opReady]: now + 60_000 } },
      operations: {
        [clientId]: {
          [opPaid]: {
            state: 'committed',
            model: 'gemini-4-hydrogen',
            reportFile: paidFile,
            createdAt: now - 10_000,
            updatedAt: now - 5_000,
            expiresAt: now + DEFAULT_OPERATION_TTL_MS,
            gated: true,
          },
          [opReady]: {
            state: 'ready',
            model: 'gemini-4-hydrogen',
            reportFile: readyFile,
            createdAt: now - 4_000,
            updatedAt: now - 3_000,
            expiresAt: now + DEFAULT_OPERATION_TTL_MS,
            gated: true,
          },
        },
      },
      updatedAt: '2026-12-02T22:51:39.000Z',
    };
    fs.writeFileSync(authenticLedger, JSON.stringify(authenticPayload, null, 2), 'utf8');

    const store = new DurableQuotaStore(authenticLedger, { nowFn: () => now });
    assert.equal(await store.ensureInitialized(), secretHex);
    assert.equal((await store.getUsage(clientId)).used, 1);
    const paidReplay = await store.claimOperation({ clientId, operationId: opPaid });
    assert.equal(paidReplay.status, 'committed');
    assert.equal(paidReplay.alreadyCommitted, true);
    assert.equal((paidReplay.report as { id: string }).id, 'rep_dec2_paid');
    const readyClaim = await store.claimOperation({ clientId, operationId: opReady });
    assert.equal(readyClaim.status, 'committed');
    assert.equal(readyClaim.used, 2);
    store.close();

    // Repair inventory also accepts the exact same authentic Dec 2 ledger without throwing
    const inv = inventoryFaultyMigrationRepair(authenticLedger, { nowMs: now });
    assert.equal(inv.identityMismatch, false);
    assert.equal(inv.conflicts.length, 0);

    // 2. Stripped v3 missing `operations` MUST be rejected
    const strippedOpsLedger = path.join(tmpDir, 'stripped-ops.json');
    fs.writeFileSync(
      strippedOpsLedger,
      JSON.stringify({
        version: 3,
        secretHex,
        usage: { [clientId]: { used: 1, updatedAt: now } },
        reservations: {},
        updatedAt: '2026-12-02T22:51:39.000Z',
      }),
      'utf8'
    );
    const sOps = new DurableQuotaStore(strippedOpsLedger);
    await assert.rejects(
      () => sOps.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError && /operations/i.test(err.message)
    );
    sOps.close();

    // 3. Stripped v3 missing `reservations` MUST be rejected
    const strippedResLedger = path.join(tmpDir, 'stripped-res.json');
    fs.writeFileSync(
      strippedResLedger,
      JSON.stringify({
        version: 3,
        secretHex,
        usage: { [clientId]: { used: 1, updatedAt: now } },
        operations: {},
        updatedAt: '2026-12-02T22:51:39.000Z',
      }),
      'utf8'
    );
    const sRes = new DurableQuotaStore(strippedResLedger);
    await assert.rejects(
      () => sRes.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError && /reservations/i.test(err.message)
    );
    sRes.close();

    // 4. Malformed `updatedAt` MUST be rejected
    const badUpdatedAtLedger = path.join(tmpDir, 'bad-updated-at.json');
    fs.writeFileSync(
      badUpdatedAtLedger,
      JSON.stringify({
        version: 3,
        secretHex,
        usage: {},
        reservations: {},
        operations: {},
        updatedAt: 'not-a-valid-date',
      }),
      'utf8'
    );
    const sBad = new DurableQuotaStore(badUpdatedAtLedger);
    await assert.rejects(
      () => sBad.ensureInitialized(),
      (err: unknown) => err instanceof QuotaPersistenceError && /updatedAt/i.test(err.message)
    );
    sBad.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D7 & Defect 4: Unified deep report validator rejects {}, { id, assetTitle }, and hollow shells identically across SQLite and client recovery', async () => {
  const validReport = buildValidAuditReportFixture({ id: 'ok', assetTitle: 'Real Deck' });
  const titleOnlyStub = { id: 'paid-record', assetTitle: 'Title only' };
  const hollowShell = {
    id: 'hollow-shell',
    assetTitle: 'Paid shell',
    slides: [{}],
    personas: { cfo: {}, visitor: {}, copywriter: {} },
    pins: [],
    rewrites: [],
    objections: [],
  };

  for (const invalid of [{}, { id: 'only-id' }, titleOnlyStub, hollowShell]) {
    assert.equal(isUsablePersistedReportPayload(invalid), false);
    assert.equal(isUsableAuditReportPayload(invalid), false);
  }
  assert.equal(isUsablePersistedReportPayload(validReport), true);
  assert.equal(isUsableAuditReportPayload(validReport), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d7-empty-payload-'));
  try {
    const now = Date.now();
    const secretHex = 'f'.repeat(64);
    const clientId = 'cli_d7_corrupt_01';
    const opId = 'op_d7_empty_obj_01';
    const fileName = expectedOpFileName(clientId, opId);

    // 1. Fresh migration with `{}` OR `{ id: 'paid-record', assetTitle: 'Title only' }` MUST throw QuotaPersistenceError
    for (const [label, badBody] of [
      ['empty', '{}'],
      ['title-only', JSON.stringify(titleOnlyStub)],
      ['hollow-shell', JSON.stringify(hollowShell)],
    ] as const) {
      const freshLedger = path.join(tmpDir, `fresh-${label}-payload.json`);
      fs.mkdirSync(`${freshLedger}.ops`, { recursive: true });
      fs.writeFileSync(path.join(`${freshLedger}.ops`, fileName), badBody, 'utf8');
      fs.writeFileSync(
        freshLedger,
        JSON.stringify({
          version: 3,
          secretHex,
          usage: { [clientId]: { used: 1, updatedAt: now } },
          reservations: {},
          operations: {
            [clientId]: {
              [opId]: {
                state: 'committed',
                model: 'gemini-4-hydrogen',
                reportFile: fileName,
                createdAt: now - 5_000,
                updatedAt: now - 2_000,
                expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
                gated: true,
              },
            },
          },
          updatedAt: new Date(now).toISOString(),
        }),
        'utf8'
      );
      const freshStore = new DurableQuotaStore(freshLedger);
      await assert.rejects(
        () => freshStore.ensureInitialized(),
        (err: unknown) => err instanceof QuotaPersistenceError,
        `Fresh migration must reject ${label} report payload`
      );
      freshStore.close();
    }

    // 1b. markOperationReady and ready-claim MUST refuse title-only / hollow reports with 0 credits charged
    const writeGuardLedger = path.join(tmpDir, 'write-guard.json');
    const writeGuardStore = new DurableQuotaStore(writeGuardLedger);
    await writeGuardStore.ensureInitialized();
    await writeGuardStore.beginOperation({ clientId, operationId: 'op_write_guard_01', gated: true, limit: 2 });
    await assert.rejects(
      () =>
        writeGuardStore.markOperationReady({
          clientId,
          operationId: 'op_write_guard_01',
          report: titleOnlyStub,
          model: 'gemini-4-hydrogen',
        }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    await assert.rejects(
      () =>
        writeGuardStore.markOperationReady({
          clientId,
          operationId: 'op_write_guard_01',
          report: hollowShell,
          model: 'gemini-4-hydrogen',
        }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    // Stage valid ready report, then tamper file on disk to title-only stub -> claim MUST charge 0 credits!
    await writeGuardStore.markOperationReady({
      clientId,
      operationId: 'op_write_guard_01',
      report: validReport,
      model: 'gemini-4-hydrogen',
    });
    const guardOpFile = expectedOpFileName(clientId, 'op_write_guard_01');
    const guardOpPath = path.join(`${writeGuardLedger}.ops`, guardOpFile);
    const savedValidRaw = fs.readFileSync(guardOpPath, 'utf8');
    fs.writeFileSync(guardOpPath, JSON.stringify(titleOnlyStub), 'utf8');
    await assert.rejects(
      () =>
        writeGuardStore.claimOperation({
          clientId,
          operationId: 'op_write_guard_01',
        }),
      (err: unknown) => err instanceof QuotaPersistenceError,
      'Damaged ready claim must fail closed with QuotaPersistenceError (503) and keep operation ID'
    );
    assert.equal((await writeGuardStore.getUsage(clientId)).used, 0, 'Damaged ready claim must charge 0 credits');
    // Restoring the matching .ops file recovers the original ready operation on retry
    fs.writeFileSync(guardOpPath, savedValidRaw, 'utf8');
    const restoredReadyClaim = await writeGuardStore.claimOperation({
      clientId,
      operationId: 'op_write_guard_01',
    });
    assert.equal(restoredReadyClaim.status, 'committed');
    assert.equal(restoredReadyClaim.used, 1);
    writeGuardStore.close();

    // 2. Existing SQLite committed row whose `.ops` file is overwritten with `{}`:
    //    - inventory puts it in `missingPayloads` (NOT `alreadyPresent`, NOT `restorable`)
    //    - `listRecoverableOperations` omits it
    //    - `claimOperation` / `beginOperation` / `cancelOperation` throw QuotaPersistenceError (never return report: {})
    //    - Express `/api/audit/claim` returns HTTP 503
    const liveLedger = path.join(tmpDir, 'live-corrupted-payload.json');
    const liveStore = new DurableQuotaStore(liveLedger);
    const liveSecret = await liveStore.ensureInitialized();
    await liveStore.beginOperation({ clientId, operationId: opId, gated: true, limit: 2 });
    await liveStore.markOperationReady({
      clientId,
      operationId: opId,
      report: buildValidAuditReportFixture({ id: 'rep_live', assetTitle: 'Live Paid Deck' }),
      model: 'gemini-4-hydrogen',
    });
    await liveStore.claimOperation({ clientId, operationId: opId });

    // Overwrite valid payload file with `{}`
    const liveOpsDir = `${liveLedger}.ops`;
    const actualFile = fs.readdirSync(liveOpsDir).find((f) => f.endsWith('.json'));
    assert.ok(actualFile);
    fs.writeFileSync(path.join(liveOpsDir, actualFile), '{}', 'utf8');

    // Write matching legacy ledger so inventory checks existing-SQLite branch too
    fs.writeFileSync(
      liveLedger,
      JSON.stringify({
        version: 3,
        secretHex: liveSecret,
        usage: { [clientId]: { used: 1, updatedAt: now } },
        reservations: {},
        operations: {
          [clientId]: {
            [opId]: {
              state: 'committed',
              model: 'gemini-4-hydrogen',
              reportFile: actualFile,
              createdAt: now - 5_000,
              updatedAt: now - 2_000,
              expiresAt: now + DEFAULT_COMMITTED_REPORT_TTL_MS,
              gated: true,
            },
          },
        },
        updatedAt: new Date(now).toISOString(),
      }),
      'utf8'
    );

    const inv = inventoryFaultyMigrationRepair(liveLedger, { nowMs: now });
    assert.equal(inv.alreadyPresent.some((r) => r.operationId === opId), false);
    assert.equal(inv.restorable.some((r) => r.operationId === opId), false);
    assert.equal(inv.missingPayloads.some((r) => r.operationId === opId), true);

    const recoverable = await liveStore.listRecoverableOperations(clientId);
    assert.equal(recoverable.some((r) => r.operationId === opId), false);

    await assert.rejects(
      () => liveStore.claimOperation({ clientId, operationId: opId }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    await assert.rejects(
      () => liveStore.beginOperation({ clientId, operationId: opId, gated: true, limit: 2 }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    await assert.rejects(
      () => liveStore.cancelOperation({ clientId, operationId: opId }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );

    // Verify Express route surfaces HTTP 503 instead of HTTP 200 { report: {} } on real cookie-authenticated replay
    liveStore.close();
    const httpLedger = path.join(tmpDir, 'http-corrupted-payload.json');
    const { app, quotaStore: httpQuotaStore } = await createDeckSurgeonApp({
      quotaLedgerPath: httpLedger,
      gatedMode: true,
      freeTeardownLimit: 2,
      serveFrontend: 'none',
      generateAuditRaw: async () => buildMinimalValidProviderJson(),
    });
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const gateRes = await fetch(`${baseUrl}/api/gate-status`);
      assert.equal(gateRes.status, 200);
      const cookieHeader = (gateRes.headers.get('set-cookie') ?? '').split(';')[0];
      assert.match(cookieHeader, /^ds_quota=/);

      const httpOpId = 'op_http_d7_corrupt_01';
      const auditRes = await fetch(`${baseUrl}/api/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-DeckSurgeon-Two-Phase': '1',
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          operationId: httpOpId,
          assetTitle: 'D7 HTTP Corrupt Replay Deck',
          targetIcp: 'VP of RevOps',
          assetType: 'raw_copy',
          primaryGoal: 'book_demos',
          analysisDepth: 'standard',
          slides: [
            {
              index: 0,
              label: 'Hero Section',
              extractedText:
                'Next-gen autonomous synergy platform for modern teams. Learn More. Trusted by innovative teams everywhere.',
            },
          ],
        }),
      });
      assert.equal(auditRes.status, 200);

      const firstClaim = await fetch(`${baseUrl}/api/audit/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({ operationId: httpOpId }),
      });
      assert.equal(firstClaim.status, 200);

      // Corrupt the persisted .ops report file on disk to `{}`
      const httpOpsDir = `${httpLedger}.ops`;
      const httpOpFile = fs.readdirSync(httpOpsDir).find((f) => f.endsWith('.json'));
      assert.ok(httpOpFile);
      fs.writeFileSync(path.join(httpOpsDir, httpOpFile), '{}', 'utf8');

      // Replaying /api/audit/claim MUST return HTTP 503 (never HTTP 200 with report: {})
      const corruptReplay = await fetch(`${baseUrl}/api/audit/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({ operationId: httpOpId }),
      });
      assert.equal(corruptReplay.status, 503, 'Corrupted committed payload replay must return HTTP 503');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      httpQuotaStore.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D9 & Defect 6: Server and repair-quota-ledger CLI share one projectRoot config root, precedence, and relative-path base (ignoring conflicting caller cwd .env.local)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d9-envlocal-'));
  try {
    const projectDir = path.join(tmpDir, 'project');
    const callerDir = path.join(tmpDir, 'caller');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(callerDir, { recursive: true });

    const envLedger = path.join(projectDir, 'from-env-file.json');
    const relativeEnvLocalLedger = './data/from-project-env-local.json';
    const expectedProjectLedger = path.resolve(projectDir, relativeEnvLocalLedger);
    const callerConflictingLedger = path.join(callerDir, 'caller-conflict.json');
    const shellLedger = path.join(tmpDir, 'from-shell-env.json');

    fs.writeFileSync(path.join(projectDir, '.env'), `DECKSURGEON_QUOTA_STORE_PATH=${envLedger}\n`, 'utf8');
    fs.writeFileSync(
      path.join(projectDir, '.env.local'),
      `DECKSURGEON_QUOTA_STORE_PATH=${relativeEnvLocalLedger}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(callerDir, '.env.local'),
      `DECKSURGEON_QUOTA_STORE_PATH=${callerConflictingLedger}\n`,
      'utf8'
    );

    // 1. Unit check: projectRoot .env.local overrides .env, resolves relative paths against projectRoot
    //    regardless of caller cwd, and explicit shell env beats projectRoot .env.local
    const envA: NodeJS.ProcessEnv = {};
    const resolvedFromProject = loadProjectQuotaConfig(projectDir, { env: envA, cwd: callerDir });
    assert.equal(resolvedFromProject, expectedProjectLedger);

    // D9: Relative shell DECKSURGEON_QUOTA_STORE_PATH also resolves from projectRoot so server & CLI always agree
    const envB: NodeJS.ProcessEnv = { DECKSURGEON_QUOTA_STORE_PATH: './shell-rel.json' };
    const resolvedFromShell = loadProjectQuotaConfig(projectDir, { env: envB, cwd: callerDir });
    assert.equal(resolvedFromShell, path.resolve(projectDir, './shell-rel.json'));

    // 2. Real CLI launched from callerDir (which has a conflicting callerDir/.env.local) MUST
    //    ignore callerDir/.env.local and match the exact path resolved by server.ts for projectRoot!
    const repoRoot = path.resolve('.');
    const childEnv = { ...process.env };
    delete childEnv.DECKSURGEON_QUOTA_STORE_PATH;
    const expectedServerLedger = loadProjectQuotaConfig(repoRoot, {
      env: { ...childEnv },
      cwd: callerDir,
    });

    const cliFromExternalCwd = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.resolve('scripts/repair-quota-ledger.mjs'), '--dry-run', '--json'],
        {
          cwd: callerDir,
          env: childEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });

    const parsedExternal = JSON.parse(cliFromExternalCwd.stdout) as {
      ledgerPath: string;
      dbPath: string;
      sqlitePresent: boolean;
    };
    assert.equal(
      cliFromExternalCwd.code,
      parsedExternal.sqlitePresent ? 0 : 2,
      `CLI exited ${cliFromExternalCwd.code}: ${cliFromExternalCwd.stderr}`
    );
    assert.notEqual(
      parsedExternal.ledgerPath,
      path.resolve(callerConflictingLedger),
      'Repair CLI must ignore conflicting .env.local in caller working directory'
    );
    assert.equal(
      parsedExternal.ledgerPath,
      expectedServerLedger,
      'Repair CLI launched from external cwd must match server.ts projectRoot config path'
    );

    // 3. Explicit shell env and --ledger must still win cleanly
    const store = new DurableQuotaStore(shellLedger);
    await store.ensureInitialized();
    store.close();

    const cliFromShell = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.resolve('scripts/repair-quota-ledger.mjs'), '--dry-run', '--json'],
        {
          cwd: callerDir,
          env: { ...childEnv, DECKSURGEON_QUOTA_STORE_PATH: shellLedger },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });
    assert.equal(cliFromShell.code, 0, `CLI exited ${cliFromShell.code}: ${cliFromShell.stderr}`);
    const parsedShell = JSON.parse(cliFromShell.stdout) as { ledgerPath: string; sqlitePresent: boolean };
    assert.equal(parsedShell.ledgerPath, path.resolve(shellLedger));
    assert.equal(parsedShell.sqlitePresent, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Ledger inventory identifies an absent configured database without creating it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-d9-absent-db-'));
  try {
    const missingLedger = path.join(tmpDir, 'never-created-ledger.json');
    const missingDb = `${missingLedger}.sqlite`;

    const cliRes = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.resolve('scripts/repair-quota-ledger.mjs'), '--dry-run', '--json'],
        {
          cwd: tmpDir,
          env: { ...process.env, DECKSURGEON_QUOTA_STORE_PATH: missingLedger },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });

    assert.equal(cliRes.code, 2, 'Absent configured SQLite database must exit 2');
    assert.match(cliRes.stderr, /No SQLite ledger at/i);
    const parsed = JSON.parse(cliRes.stdout) as {
      ledgerPath: string;
      dbPath: string;
      sqlitePresent: boolean;
      legacyLedgerPresent: boolean;
    };
    assert.equal(parsed.ledgerPath, path.resolve(missingLedger));
    assert.equal(parsed.dbPath, path.resolve(missingDb));
    assert.equal(parsed.sqlitePresent, false);
    assert.equal(parsed.legacyLedgerPresent, false);
    assert.equal(fs.existsSync(missingDb), false, 'Read-only inventory must never create the absent SQLite file');
    assert.equal(fs.existsSync(missingLedger), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A malformed fifth rewrite is rejected even when four others can render', async () => {
  const base = buildValidAuditReportFixture({ id: 'rep_fifth_rewrite_01', assetTitle: 'Five Rewrite Test' });
  assert.ok(base.rewrites.length >= 4);
  const validFour = base.rewrites.slice(0, 4);

  // Add a malformed fifth rewrite (only 1 angle instead of 3 distinct mechanisms)
  const malformedFifth = {
    ...validFour[0],
    id: 'RW-05',
    blockLabel: 'Corrupted Fifth Block',
    originalCopy: 'Original fifth block copy for validation',
    angles: [validFour[0].angles[0]],
  };
  const reportWithMalformedFifth = {
    ...base,
    rewrites: [...validFour, malformedFifth],
  };

  assert.equal(isUsablePersistedReportPayload(reportWithMalformedFifth), false);
  assert.equal(isUsableAuditReportPayload(reportWithMalformedFifth), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'decksurgeon-fifth-rewrite-'));
  try {
    const ledgerPath = path.join(tmpDir, 'fifth-rewrite-ledger.json');
    const store = new DurableQuotaStore(ledgerPath);
    await store.ensureInitialized();
    const clientId = 'cli_fifth_rewrite_01';
    const opId = 'op_fifth_rewrite_01';
    await store.beginOperation({ clientId, operationId: opId, gated: true, limit: 2 });

    await assert.rejects(
      () =>
        store.markOperationReady({
          clientId,
          operationId: opId,
          report: reportWithMalformedFifth,
          model: 'gemini-4-hydrogen',
        }),
      (err: unknown) => err instanceof QuotaPersistenceError
    );
    assert.equal((await store.getUsage(clientId)).used, 0);
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});




