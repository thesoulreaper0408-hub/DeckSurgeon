import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRawCopySegments,
  computeAuditDelta,
  computeCompositeScore,
  countWords,
  createBoundedVaultBackupParts,
  createPortableSnapshotEnvelope,
  createPortableVaultBackupEnvelope,
  createRestorableReportExport,
  deduplicateImportedReportsAgainstLiveVault,
  escapeHtml,
  escapeMarkdownSafe,
  evaluatePersonaHardCap,
  generateFaqMarkdown,
  generateFullPlaybookMarkdown,
  generateSafeFaqHtml,
  generateWinnersMarkdown,
  getTooltipPlacement,
  getVerdictBand,
  isValidRasterDataUrl,
  postProcessAuditOutput,
  preflightImportFileHeader,
  reconcileVaultParentLinks,
  resolveDisplayPinPositions,
  separateOverlappingPins,
  splitRawCopyIntoSections,
  validateAndSanitizeImportPayload,
  validateAndSanitizeSnapshotImport,
  validateRewriteAngles,
} from './forensicLogic';
import {
  parseImageHeaderDimensions,
  validateDecodedPixelBudget,
  validateLargePngStreamAsync,
  validateRasterBinaryPayload,
  validateRasterBinaryPayloadDetailed,
} from './imageBounds';
import {
  classifyCancelHttpOutcome,
  classifyClaimHttpOutcome,
  classifyInitialAuditHttpOutcome,
  CLOSED_OWNER_POST_FLIGHT_GRACE_MS,
  evaluatePendingOpReconcileAction,
  getPendingOpStorageKey,
  isOperationOwnerLockHeld,
  isUsableAuditReportPayload,
  LEGACY_PENDING_OP_STORAGE_KEY,
  markPendingOperationOwnerClosed,
  mergeRecoveredReportWithLocal,
  OWNER_LEASE_TTL_MS,
  parseStrictJsonObject,
  PENDING_OP_KEY_PREFIX,
  PENDING_OPS_STORAGE_KEY,
  PRE_REGISTRATION_404_GRACE_MS,
  probeOperationOwnerLock,
  readPendingOperation,
  readPendingOperations,
  RecoveryRetryScheduler,
  removePendingOperation,
  shouldAckAndClearSavedOperation,
  shouldDropPendingOpOn404,
  upsertPendingOperation,
  type StorageLike,
} from './operationRecovery';
import {
  generateRunMarkers,
  verifyMultimodalReceiptEvidence,
} from '../../scripts/capture-live-receipt.mjs';
import {
  __resetVaultMemoryForTests,
  getVaultDurabilitySummary,
  getVaultPersistenceStatus,
  hasPendingVaultWrites,
  listAuditsFromVault,
  loadFullAuditFromVault,
  mergeAndSaveAuditToVault,
  saveAuditMetadataToVault,
  saveAuditToVault,
} from './vaultStorage';
import {
  buildFlowSyncDemoReport,
  buildNexusGridDemoReport,
  getDemoCaseSummaries,
} from '../data/demos';
import type { SurgicalPin } from '../types/audit';
import zlib from 'node:zlib';

// Valid 1x1 transparent PNG (with IHDR + IDAT + IEND)
const VALID_1X1_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function buildValidRawAuditPayload() {
  const mkAngles = (tag: string) => [
    {
      rank: 1,
      angleId: 'direct_response_proof',
      angleLabel: 'Direct-Response Proof',
      rewrittenCopy: `Proof angle for ${tag}: Cut onboarding from 14 days to 2 hours.`,
      rationale: 'Concrete quantified outcome.',
    },
    {
      rank: 2,
      angleId: 'pain_mechanism',
      angleLabel: 'Pain-Mechanism',
      rewrittenCopy: `Pain angle for ${tag}: Stop burning 11 hours/week reconciling CSV exports.`,
      rationale: 'Calls out exact workflow bleed.',
    },
    {
      rank: 3,
      angleId: 'contrarian_wedge',
      angleLabel: 'Contrarian Wedge',
      rewrittenCopy: `Contrarian angle for ${tag}: Your ops team does not need another AI copilot.`,
      rationale: 'Breaks category fatigue immediately.',
    },
  ];

  const mkObjections = () =>
    [55, 92, 74, 81, 63, 49, 38].map((kill, idx) => ({
      id: `RAW-OBJ-${idx + 1}`,
      rank: idx + 1,
      killProbabilityPct: kill,
      persona: idx % 3 === 0 ? 'cfo' : idx % 3 === 1 ? 'visitor' : 'copywriter',
      objectionTitle: `Objection #${idx + 1} title`,
      prospectInnerMonologue: `Inner monologue for objection ${idx + 1}`,
      faqAnswerBlock: `Concrete FAQ answer for objection ${idx + 1}`,
      missingProofAsset: `Concrete proof asset ${idx + 1}`,
      riskReversalGuarantee: `14-day pilot guarantee ${idx + 1}`,
    }));

  return {
    compositeScore: 95, // Deliberately inflated by AI
    verdictBand: 'CATEGORY KILLER',
    executiveSummary: 'Inflated summary test with real evidence.',
    blinkTestVerdict: {
      passed: false,
      whatIsItGuess: 'Some kind of AI workflow tool',
      whoIsItForGuess: 'Unclear enterprise teams',
      whyCareGuess: 'No concrete metric shown',
      coldVisitorVerdict: 'Fails 5-second test due to buzzwords.',
      topConfusionPinIds: ['RAW-PIN-A'],
    },
    personas: {
      cfo: {
        score: 88, // Deliberately higher than 100 - 60 = 40
        headlineVerdict: 'Weak unit economics',
        biggestDealbreaker: 'Fake $4.2T top-down TAM',
        topWin: 'Clear ask amount',
        deductions: [
          { rule: 'Fake TAM math', pointsDeducted: 30 },
          { rule: 'No ROI payback model', pointsDeducted: 30 },
        ],
      },
      visitor: {
        score: 40,
        headlineVerdict: 'Confusing hero',
        biggestDealbreaker: 'Buzzwords hide product category',
        topWin: 'Clean typography',
        deductions: [
          { rule: '5s fail', pointsDeducted: 30 },
          { rule: 'Jargon density', pointsDeducted: 30 },
        ],
      },
      copywriter: {
        score: 50,
        headlineVerdict: 'Vague CTA',
        biggestDealbreaker: 'Dead Learn More CTA',
        topWin: 'Short paragraphs',
        deductions: [
          { rule: 'Vague headline', pointsDeducted: 25 },
          { rule: 'Dead CTA', pointsDeducted: 25 },
        ],
      },
    },
    pins: [
      {
        id: 'RAW-PIN-A',
        slideIndex: 99, // Out of range -> clamped to 0
        x: 999,
        y: -5,
        persona: 'cfo',
        severity: 'bleed',
        category: 'TAM',
        title: 'Bad TAM',
        quotedWeakText: '$4T TAM',
        diagnosis: 'Fake top-down math',
        surgicalFix: 'Use bottom-up ACV math',
        estimatedLiftPct: 20,
      },
      {
        id: 'RAW-PIN-B',
        slideIndex: 0,
        x: 96,
        y: 4, // Intentionally identical clamped anchor to RAW-PIN-A to verify canonical preservation!
        persona: 'copywriter',
        severity: 'bleed',
        category: 'CTA',
        title: 'Dead CTA',
        quotedWeakText: 'Learn More',
        diagnosis: 'No clear value exchange',
        surgicalFix: 'Book a 15-Min Live Stack Audit',
        estimatedLiftPct: 18,
      },
    ],
    rewrites: [
      {
        id: 'RAW-RW-1',
        slotType: 'headline',
        blockLabel: 'Hero Headline',
        linkedPinId: 'RAW-PIN-A',
        slideIndex: 0,
        originalCopy: 'Empowering modern synergy',
        whyItBleeds: 'Zero concrete category or outcome.',
        angles: mkAngles('headline'),
      },
      {
        id: 'RAW-RW-2',
        slotType: 'subheadline',
        blockLabel: 'Hero Subheadline',
        linkedPinId: 'RAW-PIN-B',
        slideIndex: 0,
        originalCopy: 'Next-gen autonomous workflows',
        whyItBleeds: 'Buzzword salad.',
        angles: mkAngles('subheadline'),
      },
      {
        id: 'RAW-RW-3',
        slotType: 'value_bullets',
        blockLabel: 'Value Bullets',
        linkedPinId: 'NON_EXISTENT_PIN',
        slideIndex: 0,
        originalCopy: 'Fast, secure, scalable',
        whyItBleeds: 'Generic claims.',
        angles: mkAngles('bullets'),
      },
      {
        id: 'RAW-RW-4',
        slotType: 'cta',
        blockLabel: 'Primary CTA',
        linkedPinId: 'RAW-PIN-B',
        slideIndex: 0,
        originalCopy: 'Learn More',
        whyItBleeds: 'High friction SDR ambush.',
        angles: mkAngles('cta'),
      },
    ],
    objections: mkObjections(),
  };
}

test('Demo 1 (FlowSync AI) and Demo 2 (NexusGrid) exact score, deduction arithmetic, and derived word counts', () => {
  const d1 = buildFlowSyncDemoReport();
  const d2 = buildNexusGridDemoReport();

  assert.equal(d1.personas.cfo.score, 39);
  assert.equal(d1.personas.visitor.score, 44);
  assert.equal(d1.personas.copywriter.score, 40);
  assert.equal(
    computeCompositeScore(
      d1.personas.cfo.score,
      d1.personas.visitor.score,
      d1.personas.copywriter.score
    ),
    41
  );
  assert.equal(d1.compositeScore, 41);
  assert.equal(d1.verdictBand, 'SEVERE FRICTION');
  assert.equal(d1.slides.length, 3);
  assert.equal(d1.pins.length, 9);
  assert.equal(d1.rewrites.length, 4);
  assert.equal(d1.objections.length, 7);

  for (const slide of [...d1.slides, ...d2.slides]) {
    assert.equal(
      slide.wordCount,
      countWords(slide.extractedText),
      `Demo slide "${slide.label}" wordCount must equal countWords(extractedText)`
    );
  }

  for (const p of [d1.personas.cfo, d1.personas.visitor, d1.personas.copywriter]) {
    const sum = p.deductions.reduce((acc, item) => acc + item.pointsDeducted, 0);
    assert.equal(100 - sum, p.score);
  }

  assert.equal(d2.personas.cfo.score, 32);
  assert.equal(d2.personas.visitor.score, 42);
  assert.equal(d2.personas.copywriter.score, 40);
  assert.equal(d2.compositeScore, 38);
  assert.equal(d2.verdictBand, 'CRITICAL HEMORRHAGE');
  assert.equal(d2.slides.length, 4);
  assert.equal(d2.pins.length, 10);
  assert.equal(d2.rewrites.length, 4);
  assert.equal(d2.objections.length, 7);
});

test('Verdict bands map cleanly to exact thresholds', () => {
  assert.equal(getVerdictBand(0), 'CRITICAL HEMORRHAGE');
  assert.equal(getVerdictBand(39), 'CRITICAL HEMORRHAGE');
  assert.equal(getVerdictBand(40), 'SEVERE FRICTION');
  assert.equal(getVerdictBand(59), 'SEVERE FRICTION');
  assert.equal(getVerdictBand(60), 'SUB-OPTIMAL');
  assert.equal(getVerdictBand(74), 'SUB-OPTIMAL');
  assert.equal(getVerdictBand(75), 'SURGICAL READY');
  assert.equal(getVerdictBand(89), 'SURGICAL READY');
  assert.equal(getVerdictBand(90), 'CATEGORY KILLER');
  assert.equal(getVerdictBand(100), 'CATEGORY KILLER');
});

test('Pin clamping and spiral anti-clustering separates overlapping pins within [4, 96]', () => {
  const basePin: Omit<SurgicalPin, 'id' | 'x' | 'y'> = {
    slideIndex: 0,
    persona: 'cfo',
    severity: 'bleed',
    category: 'Test',
    title: 'Test Pin',
    quotedWeakText: 'quote',
    diagnosis: 'diag',
    surgicalFix: 'fix',
    estimatedLiftPct: 10,
  };

  const collided: SurgicalPin[] = [
    { ...basePin, id: 'PIN-01', x: -10, y: 120 },
    { ...basePin, id: 'PIN-02', x: 4, y: 96 },
    { ...basePin, id: 'PIN-03', x: 50, y: 50 },
    { ...basePin, id: 'PIN-04', x: 51, y: 50 },
  ];

  const resolved = separateOverlappingPins(collided, 6.5);
  for (const p of resolved) {
    assert.ok(p.x >= 4 && p.x <= 96, `x out of bounds: ${p.x}`);
    assert.ok(p.y >= 4 && p.y <= 96, `y out of bounds: ${p.y}`);
  }
  const d01 = Math.hypot(resolved[0].x - resolved[1].x, resolved[0].y - resolved[1].y);
  const d23 = Math.hypot(resolved[2].x - resolved[3].x, resolved[2].y - resolved[3].y);
  assert.ok(d01 >= 6.5, `Pin 0-1 still colliding: ${d01}`);
  assert.ok(d23 >= 6.5, `Pin 2-3 still colliding: ${d23}`);
});

test('Strict postProcessAuditOutput enforces deduction arithmetic, explicit hard caps, canonical pin coords, and pinId remapping', () => {
  const raw = buildValidRawAuditPayload();
  const slides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Sample text',
      wordCount: 2,
    },
  ];

  const processed = postProcessAuditOutput(raw, {
    assetTitle: 'Test Deck',
    assetType: 'pitch_deck',
    targetIcp: 'Seed VCs',
    primaryGoal: 'raise_capital',
    analysisDepth: 'standard',
    slides,
    minPins: 2,
  });

  // CFO clamped to 100 - 60 = 40 (and hard cap <=48 applies if score exceeded 48)
  // Visitor = 40, Copywriter = 50 -> hard cap <=48 triggered by 'Dead Learn More CTA'!
  assert.equal(processed.personas.cfo.score, 40);
  assert.equal(processed.personas.visitor.score, 40);
  assert.equal(processed.personas.copywriter.score, 48);
  assert.equal(processed.personas.copywriter.hardCapApplied, 48);
  assert.equal(processed.compositeScore, computeCompositeScore(40, 40, 48));
  assert.equal(processed.verdictBand, 'SEVERE FRICTION');

  // Canonical pin coordinates must NOT be mutated by spiral anti-clustering (both clamped to 96, 4)
  assert.equal(processed.pins[0].id, 'PIN-01');
  assert.equal(processed.pins[1].id, 'PIN-02');
  assert.equal(processed.pins[0].x, 96);
  assert.equal(processed.pins[0].y, 4);
  assert.equal(processed.pins[1].x, 96);
  assert.equal(processed.pins[1].y, 4);

  // Remapped linkedPinId and topConfusionPinIds; invalid pin refs become null
  assert.equal(processed.rewrites[0].linkedPinId, 'PIN-01');
  assert.equal(processed.rewrites[1].linkedPinId, 'PIN-02');
  assert.equal(processed.rewrites[2].linkedPinId, null);
  assert.deepEqual(processed.blinkTestVerdict.topConfusionPinIds, ['PIN-01']);

  // Strictly 7 objections sorted descending
  assert.equal(processed.objections.length, 7);
  assert.equal(processed.objections[0].killProbabilityPct, 92);
  assert.equal(processed.objections[0].rank, 1);
  assert.equal(processed.objections[6].killProbabilityPct, 38);
});

test('Strict postProcessAuditOutput rejects empty {}, null/missing personas, insufficient pins, missing rewrites, and missing objections', () => {
  const slides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Sample text',
      wordCount: 2,
    },
  ];
  const ctx = {
    assetTitle: 'Strict Validation Test',
    assetType: 'raw_copy' as const,
    targetIcp: 'SaaS Founders',
    primaryGoal: 'book_demos' as const,
    analysisDepth: 'standard' as const,
    slides,
  };

  // Empty object must throw (NEVER fabricate placeholder audit!)
  assert.throws(() => postProcessAuditOutput({}, ctx), /Invalid audit payload|persona/i);

  // Missing persona must throw
  const missingVisitor = buildValidRawAuditPayload();
  delete (missingVisitor.personas as Record<string, unknown>).visitor;
  assert.throws(() => postProcessAuditOutput(missingVisitor, ctx), /visitor/i);

  // Null persona score must throw (must NOT silently coerce Number(null) === 0!)
  const nullScore = buildValidRawAuditPayload();
  (nullScore.personas.cfo as Record<string, unknown>).score = null;
  assert.throws(() => postProcessAuditOutput(nullScore, ctx), /cfo/i);

  // Insufficient pins against minPins: 8 must throw
  const tooFewPins = buildValidRawAuditPayload();
  assert.throws(
    () => postProcessAuditOutput(tooFewPins, { ...ctx, minPins: 8 }),
    /at least 8/i
  );

  // Fewer than 4 rewrites must throw
  const tooFewRewrites = buildValidRawAuditPayload();
  tooFewRewrites.rewrites = tooFewRewrites.rewrites.slice(0, 2);
  assert.throws(() => postProcessAuditOutput(tooFewRewrites, ctx), /at least 4.*rewrite/i);

  // Fewer than 7 objections must throw
  const tooFewObjections = buildValidRawAuditPayload();
  tooFewObjections.objections = tooFewObjections.objections.slice(0, 3);
  assert.throws(() => postProcessAuditOutput(tooFewObjections, ctx), /7 ranked objections/i);
});

test('validateRewriteAngles enforces exact 3 distinct angleIds, ranks 1..3, and rejects recycled reroll angles', () => {
  const original = 'Reimagining Enterprise Workflow Synergy';
  assert.throws(() => validateRewriteAngles([], original), /exactly 3/i);

  // 4-angle array must be rejected (no silent slicing)
  assert.throws(
    () =>
      validateRewriteAngles(
        [
          { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: 'Angle 1 copy', rationale: 'ok' },
          { rank: 2, angleId: 'pain_mechanism', angleLabel: 'Pain', rewrittenCopy: 'Angle 2 copy', rationale: 'ok' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'Angle 3 copy', rationale: 'ok' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Extra', rewrittenCopy: 'Angle 4 copy', rationale: 'ok' },
        ],
        original
      ),
    /exactly 3/i
  );

  // Mislabeled or duplicate angleId must be rejected (never relabeled by position)
  assert.throws(
    () =>
      validateRewriteAngles(
        [
          { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: 'Angle 1 copy', rationale: 'ok' },
          { rank: 2, angleId: 'direct_response_proof', angleLabel: 'Pain', rewrittenCopy: 'Angle 2 copy', rationale: 'ok' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'Angle 3 copy', rationale: 'ok' },
        ],
        original
      ),
    /duplicate mechanism/i
  );

  // Repeating original copy must be rejected
  assert.throws(
    () =>
      validateRewriteAngles(
        [
          { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: original, rationale: 'same' },
          { rank: 2, angleId: 'pain_mechanism', angleLabel: 'Pain', rewrittenCopy: 'Angle 2', rationale: 'ok' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'Angle 3', rationale: 'ok' },
        ],
        original
      ),
    /repeated the original/i
  );

  // Duplicate angle copy must be rejected
  assert.throws(
    () =>
      validateRewriteAngles(
        [
          { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: 'Duplicate copy here', rationale: 'ok' },
          { rank: 2, angleId: 'pain_mechanism', angleLabel: 'Pain', rewrittenCopy: 'duplicate copy here', rationale: 'ok' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'Third distinct copy', rationale: 'ok' },
        ],
        original
      ),
    /duplicated another angle/i
  );

  const valid = validateRewriteAngles(
    [
      { rank: 2, angleId: 'pain_mechanism', angleLabel: 'Pain', rewrittenCopy: 'Stop fixing broken CRM syncs by hand.', rationale: 'Pain.' },
      { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: 'Cut RevOps reconciliation by 11 hrs/wk.', rationale: 'Quantified.' },
      { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'No more AI workflow theatre—just deterministic sync.', rationale: 'Contrarian.' },
    ],
    original
  );
  assert.equal(valid.length, 3);
  assert.equal(valid[0].rank, 1);
  assert.equal(valid[0].angleId, 'direct_response_proof');
  assert.equal(valid[2].rank, 3);

  // Recycled phrasing from previousAngles during reroll must be rejected
  assert.throws(
    () =>
      validateRewriteAngles(
        [
          { rank: 1, angleId: 'direct_response_proof', angleLabel: 'Proof', rewrittenCopy: 'Cut RevOps reconciliation by 11 hrs/wk.', rationale: 'Recycled.' },
          { rank: 2, angleId: 'pain_mechanism', angleLabel: 'Pain', rewrittenCopy: 'Brand new pain angle copy.', rationale: 'Fresh.' },
          { rank: 3, angleId: 'contrarian_wedge', angleLabel: 'Wedge', rewrittenCopy: 'Brand new contrarian wedge copy.', rationale: 'Fresh.' },
        ],
        original,
        { previousAngles: valid }
      ),
    /recycled copy/i
  );
});

test('evaluatePersonaHardCap triggers exact CFO (<=48), Visitor (<=46), and Copywriter (<=48) caps', () => {
  assert.equal(
    evaluatePersonaHardCap('cfo', [{ rule: 'Top-down fake $4.2T TAM', pointsDeducted: 15 }], true).cap,
    48
  );
  assert.equal(
    evaluatePersonaHardCap('visitor', [{ rule: 'Fails 5-second blink test', pointsDeducted: 15 }], false).cap,
    46
  );
  assert.equal(
    evaluatePersonaHardCap(
      'copywriter',
      [
        { rule: 'Vague hero H1 headline', pointsDeducted: 12 },
        { rule: 'Dead Learn More CTA', pointsDeducted: 15 },
      ],
      true
    ).cap,
    48
  );
  assert.equal(
    evaluatePersonaHardCap('cfo', [{ rule: 'Minor chart font size', pointsDeducted: 5 }], true).cap,
    null
  );
});

test('Raw Copy splitter preserves heading-only sections, preambles, and decimal numbers (1.2, $4.2T, 2.4x)', () => {
  const md = `Intro preamble before any heading.\n\n## Hero\n\n## Pricing\n$99 per month with 2.4x ROI and v1.2 SLA.`;
  const resMd = splitRawCopyIntoSections(md);
  assert.equal(resMd.slides.length, 3);
  assert.equal(resMd.slides[0].label, 'Opening / Preamble');
  assert.ok(resMd.slides[0].extractedText.includes('Intro preamble'));
  assert.equal(resMd.slides[1].label, 'Hero');
  assert.equal(resMd.slides[1].extractedText, 'Hero');
  assert.equal(resMd.slides[2].label, 'Pricing');

  // Decimal numbers must NEVER be split across sentence chunks
  const decimalWall = Array.from(
    { length: 40 },
    (_, i) => `Metric ${i + 1} delivers 2.4x ROI on v1.2 with $4.2T context across teams.`
  ).join(' ');
  const resWall = splitRawCopyIntoSections(decimalWall);
  assert.ok(resWall.slides.length >= 2);
  for (const slide of resWall.slides) {
    assert.equal(/\b2\.$/.test(slide.extractedText.trim()), false, 'Split mid-decimal 2.4x');
    assert.equal(/^\.4x/.test(slide.extractedText.trim()), false, 'Started mid-decimal .4x');
  }
});

test('Raw Copy 3-tier matcher matches smart-quote variants and puts unmatched pins in rail', () => {
  const source = 'We “empower” modern   teams with synergy.';
  const pinMatch: SurgicalPin = {
    id: 'PIN-01',
    slideIndex: 0,
    x: 20,
    y: 20,
    persona: 'copywriter',
    severity: 'bleed',
    category: 'Jargon',
    title: 'Buzzword',
    quotedWeakText: '"empower" modern teams',
    diagnosis: 'Weak',
    surgicalFix: 'Fix',
    estimatedLiftPct: 12,
  };
  const pinUnmatched: SurgicalPin = {
    ...pinMatch,
    id: 'PIN-02',
    quotedWeakText: 'Nonexistent phrase not in copy',
  };

  const { segments, unmatchedPins } = buildRawCopySegments(source, [pinMatch, pinUnmatched]);
  assert.ok(segments.some((s) => s.pin?.id === 'PIN-01'));
  assert.equal(unmatchedPins.length, 1);
  assert.equal(unmatchedPins[0].id, 'PIN-02');
});

test('Escaped Safe HTML and Markdown exports neutralize HTML XSS AND Markdown syntax injection', () => {
  const d1 = buildFlowSyncDemoReport();
  const payloadScript = `<script>alert("xss")</script> & 'quoted'`;
  const payloadMd = `![evil](https://attacker.test/x.png) [click](javascript:alert(1)) | **bold**`;

  d1.assetTitle = `Acme ${payloadScript}`;
  d1.targetIcp = `CFOs ${payloadMd}`;
  d1.objections[0].objectionTitle = `${payloadScript} Pricing?`;
  d1.objections[0].faqAnswerBlock = `<img src=x onerror="alert(1)"> ${payloadMd}`;

  const html = generateSafeFaqHtml(d1);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.equal(escapeHtml(`"a'&<b>`), '&quot;a&#39;&amp;&lt;b&gt;');

  // Markdown & GFM autolink/ordered-list injection syntax must be escaped without corrupting HTML entities
  const escapedMd = escapeMarkdownSafe(
    `![x](https://a.com) [a](b) | 'ok'\n1. Ordered item\nwww.evil.test user@evil.test`
  );
  assert.ok(escapedMd.includes('\\!\\[x\\]\\(https\\://a.com\\)'));
  assert.ok(escapedMd.includes('\\[a\\]\\(b\\)'));
  assert.ok(escapedMd.includes('\\|'));
  assert.ok(escapedMd.includes('&#39;ok&#39;'));
  assert.ok(escapedMd.includes('1\\. Ordered item'));
  assert.ok(escapedMd.includes('www\\.evil.test'));
  assert.ok(escapedMd.includes('user\\@evil.test'));
  assert.equal(escapedMd.includes('&\\#39;'), false);

  const winnersMd = generateWinnersMarkdown(d1);
  const faqMd = generateFaqMarkdown(d1);
  const playbookMd = generateFullPlaybookMarkdown(d1);
  for (const output of [winnersMd, faqMd, playbookMd]) {
    assert.equal(output.includes('<script>'), false);
    assert.equal(output.includes('![evil](https://attacker.test/x.png)'), false);
  }
});

test('Snapshot and DECKSURGEON_VAULT_BACKUP import roundtrips Blink Test session, edits, isDemo, parent links, and rejects spoofed raster bytes or empty slides', () => {
  const report = buildFlowSyncDemoReport();
  report.rewrites[0].selectedAngleRank = 2;
  report.rewrites[0].customEditedCopy[2] = 'Custom CFO-ready headline saved in snapshot';
  report.objections[0].proofAssetCompleted = true;
  report.objections[2].proofAssetCompleted = true;
  report.lastBlinkTestSession = {
    completedAt: '2026-12-01T10:00:00.000Z',
    userWhatAnswer: 'Know what it sells? No',
    userWhoAnswer: 'Target buyer obvious? Unsure',
    userWhyAnswer: 'Real proof visible? No',
    gutChecks: {
      sellsClear: 'no',
      buyerObvious: 'unsure',
      proofVisible: 'no',
    },
  };

  const env = createPortableSnapshotEnvelope(report);
  env.report.objections = [...env.report.objections].reverse();
  const serialized = JSON.stringify(env);

  const imported = validateAndSanitizeSnapshotImport(
    serialized,
    serialized.length,
    new Set([report.id])
  );
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.notEqual(imported.report.id, report.id);
    assert.equal(imported.report.isDemo, true);
    assert.equal(imported.report.rewrites[0].selectedAngleRank, 2);
    assert.equal(
      imported.report.rewrites[0].customEditedCopy[2],
      'Custom CFO-ready headline saved in snapshot'
    );
    assert.deepEqual(imported.report.lastBlinkTestSession?.gutChecks, {
      sellsClear: 'no',
      buyerObvious: 'unsure',
      proofVisible: 'no',
    });
    assert.equal(imported.report.objections[0].proofAssetCompleted, true);
    assert.equal(imported.report.objections[1].proofAssetCompleted, false);
    assert.equal(imported.report.objections[2].proofAssetCompleted, true);
  }

  // Reject fake PNG data URL whose base64 bytes do not start with PNG magic bytes
  const fakePng = structuredClone(env);
  fakePng.report.slides[0].imageDataUrl =
    'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64');
  assert.equal(isValidRasterDataUrl(fakePng.report.slides[0].imageDataUrl), false);
  assert.equal(
    validateAndSanitizeSnapshotImport(JSON.stringify(fakePng), 2000, new Set()).ok,
    false
  );

  // Reject contentless slide (neither image nor text)
  const emptySlide = structuredClone(env);
  emptySlide.report.slides[0].imageDataUrl = null;
  emptySlide.report.slides[0].extractedText = '   ';
  assert.equal(
    validateAndSanitizeSnapshotImport(JSON.stringify(emptySlide), 2000, new Set()).ok,
    false
  );

  // Multi-report DECKSURGEON_VAULT_BACKUP v1.0.0 roundtrip with intra-backup parentAuditId remapping
  const v1 = buildFlowSyncDemoReport();
  const v2 = buildNexusGridDemoReport();
  v2.parentAuditId = v1.id;
  const backupEnv = createPortableVaultBackupEnvelope([v1, v2]);
  const backupStr = JSON.stringify(backupEnv);
  const restored = validateAndSanitizeImportPayload(
    backupStr,
    backupStr.length,
    new Set([v1.id, v2.id])
  );
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.format, 'DECKSURGEON_VAULT_BACKUP');
    assert.equal(restored.reports.length, 2);
    assert.notEqual(restored.reports[0].id, v1.id);
    assert.equal(restored.reports[1].parentAuditId, restored.reports[0].id);
  }
});

test('computeAuditDelta returns exact deltas and null percentage when v1 compositeScore is 0', () => {
  const v1 = buildFlowSyncDemoReport();
  const v2 = structuredClone(v1);
  v2.id = 'v2-test';
  v2.personas.cfo.score = 76;
  v2.personas.visitor.score = 84;
  v2.personas.copywriter.score = 77;
  v2.compositeScore = computeCompositeScore(76, 84, 77); // 79
  v2.pins = v2.pins.map((p, idx) => (idx < 5 ? { ...p, severity: 'clean' } : p));

  const delta = computeAuditDelta(v1, v2);
  assert.equal(delta.compositeDelta, 38);
  assert.equal(delta.compositePctChange, Number(((38 / 41) * 100).toFixed(1)));
  assert.equal(delta.bleedDelta, -4);

  // Zero-baseline edge case must return null percentage (not synthetic 100%)
  const zeroV1 = structuredClone(v1);
  zeroV1.compositeScore = 0;
  const zeroDelta = computeAuditDelta(zeroV1, v2);
  assert.equal(zeroDelta.compositeDelta, 79);
  assert.equal(zeroDelta.compositePctChange, null);
});

test('parseImageHeaderDimensions and validateDecodedPixelBudget reject >50MP PNG decompression bombs before decode', () => {
  // Craft valid 24-byte PNG signature + IHDR chunk (length 13, type 'IHDR') with 10000 x 8000 (80MP > 50MP budget)
  const bombPng = new Uint8Array(24);
  bombPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bombPng.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bombPng.set([0x49, 0x48, 0x44, 0x52], 12); // 'IHDR'
  view.setUint32(16, 10000, false);
  view.setUint32(20, 8000, false);

  const dims = parseImageHeaderDimensions(bombPng);
  assert.deepEqual(dims, { width: 10000, height: 8000, format: 'png' });
  assert.throws(
    () => validateDecodedPixelBudget(dims!.width, dims!.height, 'bomb.png'),
    /safe decoded pixel budget/i
  );

  // Normal 1920x1080 PNG passes cleanly
  view.setUint32(16, 1920, false);
  view.setUint32(20, 1080, false);
  const okDims = parseImageHeaderDimensions(bombPng);
  assert.deepEqual(okDims, { width: 1920, height: 1080, format: 'png' });
  assert.doesNotThrow(() => validateDecodedPixelBudget(okDims!.width, okDims!.height, 'ok.png'));

  // 8-byte PNG signature stub (no IHDR/IDAT/IEND) must be rejected by isValidRasterDataUrl
  const stubPngUrl =
    'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  assert.equal(isValidRasterDataUrl(stubPngUrl), false);
  // Real 1x1 PNG passes
  assert.equal(isValidRasterDataUrl(VALID_1X1_PNG_DATA_URL), true);
});

test('Render-time resolveDisplayPinPositions separates pins within 4.5% without mutating stored pin coords', () => {
  const basePin: Omit<SurgicalPin, 'id' | 'x' | 'y'> = {
    slideIndex: 0,
    persona: 'visitor',
    severity: 'bleed',
    category: 'Overlap',
    title: 'Close Pin',
    quotedWeakText: 'quote',
    diagnosis: 'diag',
    surgicalFix: 'fix',
    estimatedLiftPct: 10,
  };

  const closePins: SurgicalPin[] = [
    { ...basePin, id: 'PIN-01', x: 50, y: 50 },
    { ...basePin, id: 'PIN-02', x: 51.5, y: 51 },
    { ...basePin, id: 'PIN-03', x: 80, y: 20 },
  ];

  const positioned = resolveDisplayPinPositions(closePins, 4.5);
  assert.equal(positioned[0].wasNudged, false);
  assert.equal(positioned[1].wasNudged, true);
  assert.equal(positioned[2].wasNudged, false);
  assert.equal(closePins[1].x, 51.5);
  assert.equal(closePins[1].y, 51);
});

test('getTooltipPlacement flips cleanly at right (>75), left (<25), top (<20), and bottom (>75) edges', () => {
  assert.deepEqual(getTooltipPlacement(12, 14), { vertical: 'below', horizontal: 'right' });
  assert.deepEqual(getTooltipPlacement(84, 15), { vertical: 'below', horizontal: 'left' });
  assert.deepEqual(getTooltipPlacement(80, 82), { vertical: 'above', horizontal: 'left' });
  assert.deepEqual(getTooltipPlacement(18, 86), { vertical: 'above', horizontal: 'right' });
  assert.deepEqual(getTooltipPlacement(50, 50), { vertical: 'above', horizontal: 'center' });
});

test('Reordered rewrite blocks preserve each editor copy on its own block and reject string booleans', () => {
  const report = buildFlowSyncDemoReport({ skipImages: true });
  report.rewrites[0].customEditedCopy[1] = 'Editor A Hero Headline';
  report.rewrites[1].customEditedCopy[1] = 'Editor B Subheadline';

  const env = createPortableSnapshotEnvelope(report);
  // Swap rewrite block order in exported file
  env.report.rewrites = [env.report.rewrites[1], env.report.rewrites[0], ...env.report.rewrites.slice(2)];

  const imported = validateAndSanitizeSnapshotImport(JSON.stringify(env), 10000, new Set());
  assert.equal(imported.ok, true);
  if (imported.ok) {
    const heroBlock = imported.report.rewrites.find((b) => b.slotType === 'headline');
    const subBlock = imported.report.rewrites.find((b) => b.slotType === 'subheadline');
    assert.equal(heroBlock?.customEditedCopy[1], 'Editor A Hero Headline');
    assert.equal(subBlock?.customEditedCopy[1], 'Editor B Subheadline');
  }

  // String "false" for proofAssetCompleted must be rejected
  const badBoolProof = structuredClone(env) as unknown as {
    report: { objections: Array<{ proofAssetCompleted: unknown }> };
  };
  badBoolProof.report.objections[0].proofAssetCompleted = 'false';
  assert.equal(
    validateAndSanitizeSnapshotImport(JSON.stringify(badBoolProof), 10000, new Set()).ok,
    false
  );

  // String "false" for isDemo must be rejected
  const badBoolDemo = structuredClone(env) as unknown as {
    report: { isDemo: unknown };
  };
  badBoolDemo.report.isDemo = 'false';
  assert.equal(
    validateAndSanitizeSnapshotImport(JSON.stringify(badBoolDemo), 10000, new Set()).ok,
    false
  );
});

test('Vault backup supports 51+ reports and legacy unversioned array/{ audits } formats', () => {
  const base = buildFlowSyncDemoReport({ skipImages: true });
  const fiftyOne = Array.from({ length: 51 }, (_, i) => ({
    ...structuredClone(base),
    id: `bulk-audit-${i + 1}`,
    assetTitle: `Bulk Audit #${i + 1}`,
  }));

  const backup = createPortableVaultBackupEnvelope(fiftyOne);
  const serialized = JSON.stringify(backup);
  const res = validateAndSanitizeImportPayload(serialized, serialized.length, new Set());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.reports.length, 51);
  }

  // Legacy top-level array
  const legacyArr = JSON.stringify([fiftyOne[0], fiftyOne[1]]);
  const resLegacyArr = validateAndSanitizeImportPayload(legacyArr, legacyArr.length, new Set());
  assert.equal(resLegacyArr.ok, true);
  if (resLegacyArr.ok) {
    assert.equal(resLegacyArr.reports.length, 2);
  }

  // Legacy { audits: [...] }
  const legacyObj = JSON.stringify({ audits: [fiftyOne[0]] });
  const resLegacyObj = validateAndSanitizeImportPayload(legacyObj, legacyObj.length, new Set());
  assert.equal(resLegacyObj.ok, true);
  if (resLegacyObj.ok) {
    assert.equal(resLegacyObj.reports.length, 1);
  }
});

test('Swapped raw pin IDs remap cleanly without collision and empty topConfusionPinIds stays empty', () => {
  const raw = buildValidRawAuditPayload();
  raw.pins[0].id = 'PIN-02';
  raw.pins[1].id = 'PIN-01';
  raw.rewrites[0].linkedPinId = 'PIN-02'; // Points to raw.pins[0] -> canonical PIN-01
  raw.rewrites[1].linkedPinId = 'PIN-01'; // Points to raw.pins[1] -> canonical PIN-02
  raw.blinkTestVerdict.topConfusionPinIds = [];

  const slides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Sample text',
      wordCount: 2,
    },
  ];
  const processed = postProcessAuditOutput(raw, {
    assetTitle: 'Swapped Pins',
    assetType: 'raw_copy',
    targetIcp: 'CTOs',
    primaryGoal: 'book_demos',
    analysisDepth: 'standard',
    slides,
    minPins: 2,
  });

  assert.equal(processed.pins[0].id, 'PIN-01');
  assert.equal(processed.pins[0].title, 'Bad TAM');
  assert.equal(processed.pins[1].id, 'PIN-02');
  assert.equal(processed.pins[1].title, 'Dead CTA');
  assert.equal(processed.rewrites[0].linkedPinId, 'PIN-01');
  assert.equal(processed.rewrites[1].linkedPinId, 'PIN-02');
  assert.deepEqual(processed.blinkTestVerdict.topConfusionPinIds, []);
});

test('Strict ledger arithmetic, false-positive cap immunity, and Deep Forensic coverage checks', () => {
  // Unrelated typography/contrast deductions must NOT trigger Copywriter cap <= 48
  assert.equal(
    evaluatePersonaHardCap(
      'copywriter',
      [
        { rule: 'Headline font size is 2px small', pointsDeducted: 5 },
        { rule: 'CTA contrast ratio slightly muted', pointsDeducted: 5 },
      ],
      true
    ).cap,
    null
  );

  // Score 1 with one 15-pt deduction must compute exact ledger score 85 (not 1)
  const rawScoreTest = buildValidRawAuditPayload();
  rawScoreTest.personas.cfo.score = 1;
  rawScoreTest.personas.cfo.deductions = [{ rule: 'Minor footnote formatting', pointsDeducted: 15 }];
  const oneSlide = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Sample text',
      wordCount: 2,
    },
  ];
  const scoreRes = postProcessAuditOutput(rawScoreTest, {
    assetTitle: 'Ledger Test',
    assetType: 'raw_copy',
    targetIcp: 'CFOs',
    primaryGoal: 'book_demos',
    analysisDepth: 'standard',
    slides: oneSlide,
    minPins: 2,
  });
  assert.equal(scoreRes.personas.cfo.score, 85);

  // Deep mode with enforceCoverage: true must reject 8 CFO-only pins on 1 slide of a 3-slide deck
  const deepRaw = buildValidRawAuditPayload();
  deepRaw.pins = Array.from({ length: 8 }, (_, idx) => ({
    ...deepRaw.pins[0],
    id: `RAW-${idx + 1}`,
    slideIndex: 0,
    persona: 'cfo',
  }));
  const threeSlides = [0, 1, 2].map((i) => ({
    index: i,
    label: `Slide ${i + 1}`,
    imageDataUrl: null,
    naturalWidth: null,
    naturalHeight: null,
    extractedText: `Slide ${i + 1} content`,
    wordCount: 3,
  }));
  assert.throws(
    () =>
      postProcessAuditOutput(deepRaw, {
        assetTitle: 'Deep Coverage',
        assetType: 'pitch_deck',
        targetIcp: 'VCs',
        primaryGoal: 'raise_capital',
        analysisDepth: 'deep_forensic',
        slides: threeSlides,
        enforceCoverage: true,
      }),
    /at least 14/i
  );
});

test('Long Markdown heading with body preserves full untruncated heading in extractedText', () => {
  const longHeading =
    'Why Mid-Market RevOps Teams Lose Fourteen Hours Every Single Week Reconciling Broken CRM Sync Pipelines';
  const md = `## ${longHeading}\nConcrete proof body text below the heading.`;
  const res = splitRawCopyIntoSections(md);
  assert.equal(res.slides.length, 1);
  assert.ok(res.slides[0].label.length <= 72);
  assert.ok(
    res.slides[0].extractedText.includes(longHeading),
    'Full heading text must remain intact in extractedText'
  );
  assert.ok(res.slides[0].extractedText.includes('Concrete proof body text'));
});

test('Blocked globalThis.indexedDB getter falls back cleanly to memory without uncaught throw', async () => {
  __resetVaultMemoryForTests();
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new Error('SecurityError: IndexedDB access denied');
    },
  });

  try {
    const listed = await listAuditsFromVault();
    assert.deepEqual(listed, []);
    assert.equal(getVaultPersistenceStatus().mode, 'memory_fallback');

    const demo = buildFlowSyncDemoReport({ skipImages: true });
    const status = await saveAuditToVault(demo);
    assert.equal(status.mode, 'memory_fallback');
    assert.ok(status.warning);
    assert.equal(hasPendingVaultWrites(), true);

    const afterSave = await listAuditsFromVault();
    assert.equal(afterSave.length, 1);
    assert.equal(afterSave[0].id, demo.id);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    __resetVaultMemoryForTests();
  }
});

test('Interrupted full save followed by metadata save retries pending assets instead of reporting durable with 0 assets', async () => {
  __resetVaultMemoryForTests();
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const metaStoreMap = new Map<string, unknown>();
  const assetStoreMap = new Map<string, { key: string; auditId: string; slideIndex: number; imageDataUrl: string }>();
  let failNextFullWrite = true;

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction(storeNames: string | string[], mode: string) {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx: Record<string, unknown> = {
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
        error: null as unknown,
      };
      const stagedMeta: Array<[string, unknown]> = [];
      const stagedAssets: Array<[string, { key: string; auditId: string; slideIndex: number; imageDataUrl: string }]> = [];

      const makeReq = (resultValue: unknown) => {
        const req: Record<string, unknown> = {
          result: resultValue,
          onsuccess: null as null | (() => void),
          onerror: null as null | (() => void),
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') req.onsuccess();
        });
        return req;
      };

      tx.objectStore = (storeName: string) => {
        if (storeName === 'audit_meta') {
          return {
            put(val: { id: string }) {
              stagedMeta.push([val.id, structuredClone(val)]);
              return {};
            },
            get(id: string) {
              return makeReq(metaStoreMap.get(id));
            },
            getAll() {
              return makeReq(Array.from(metaStoreMap.values()));
            },
            delete(id: string) {
              metaStoreMap.delete(id);
              return {};
            },
          };
        }
        return {
          put(val: { key: string; auditId: string; slideIndex: number; imageDataUrl: string }) {
            stagedAssets.push([val.key, structuredClone(val)]);
            return {};
          },
          index() {
            return {
              getAll(id: string) {
                return makeReq(Array.from(assetStoreMap.values()).filter((a) => a.auditId === id));
              },
              openKeyCursor() {
                return makeReq(null);
              },
            };
          },
        };
      };

      queueMicrotask(() => {
        const isFullWrite = mode === 'readwrite' && names.includes('audit_assets');
        if (isFullWrite && failNextFullWrite) {
          failNextFullWrite = false;
          tx.error = new Error('Simulated aborted 3-slide transaction');
          if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
          return;
        }
        for (const [k, v] of stagedMeta) metaStoreMap.set(k, v);
        for (const [k, v] of stagedAssets) assetStoreMap.set(k, v);
        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
      });

      return tx;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const req: Record<string, unknown> = {
          result: fakeDb,
          onsuccess: null as null | (() => void),
          onerror: null as null | (() => void),
          onblocked: null as null | (() => void),
          onupgradeneeded: null as null | (() => void),
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    },
  });

  try {
    const report = buildFlowSyncDemoReport({ skipImages: true });
    report.slides = report.slides.map((s) => ({ ...s, imageDataUrl: VALID_1X1_PNG_DATA_URL }));

    // First full save aborts -> must fall back and keep pending assets dirty
    const st1 = await saveAuditToVault(report);
    assert.equal(st1.mode, 'memory_fallback');
    assert.equal(assetStoreMap.size, 0);
    assert.equal(hasPendingVaultWrites(), true);

    // Next metadata save (proof checkoff) MUST atomically retry pending slide assets before reporting indexeddb
    report.objections[0].proofAssetCompleted = true;
    const st2 = await saveAuditMetadataToVault(report);
    assert.equal(st2.mode, 'indexeddb');
    assert.equal(assetStoreMap.size, 3, 'All 3 slide assets must be flushed into audit_assets!');
    assert.equal(hasPendingVaultWrites(), false);

    const hydrated = await loadFullAuditFromVault(report.id);
    assert.equal(hydrated?.objections[0].proofAssetCompleted, true);
    assert.equal(hydrated?.slides[2].imageDataUrl, VALID_1X1_PNG_DATA_URL);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    __resetVaultMemoryForTests();
  }
});

test('Demo summaries derive exact counts directly from canonical fixtures', () => {
  const summaries = getDemoCaseSummaries();
  assert.equal(summaries.length, 2);
  assert.ok(summaries[0].summary.includes('9 pinned leaks'));
  assert.ok(summaries[1].summary.includes('10 pinned leaks'));
});

test('Defect 1: Aborting saveAuditToVault while an IDB write is held open calls tx.abort and commits zero rows', async () => {
  __resetVaultMemoryForTests();
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const metaStoreMap = new Map<string, unknown>();
  const assetStoreMap = new Map<string, unknown>();
  let releasePendingTx: (() => void) | null = null;
  let txAbortCalled = false;

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction(storeNames: string | string[], mode: string) {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const stagedMeta = new Map<string, unknown>();
      const stagedAssets = new Map<string, unknown>();
      let aborted = false;

      const tx: Record<string, unknown> = {
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
        abort() {
          if (aborted) return;
          aborted = true;
          txAbortCalled = true;
          stagedMeta.clear();
          stagedAssets.clear();
          queueMicrotask(() => {
            if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
          });
        },
        objectStore(name: string) {
          return {
            put(val: Record<string, unknown>) {
              if (name === 'audit_meta') stagedMeta.set(String(val.id), val);
              if (name === 'audit_assets') stagedAssets.set(String(val.key), val);
              return {};
            },
            getAll() {
              const req: Record<string, unknown> = { result: Array.from(metaStoreMap.values()), onsuccess: null };
              queueMicrotask(() => {
                if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              });
              return req;
            },
          };
        },
      };

      if (mode === 'readwrite' && names.includes('audit_assets')) {
        releasePendingTx = () => {
          if (aborted) return;
          for (const [k, v] of stagedMeta) metaStoreMap.set(k, v);
          for (const [k, v] of stagedAssets) assetStoreMap.set(k, v);
          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
        };
      } else {
        queueMicrotask(() => {
          if (!aborted && typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
        });
      }
      return tx;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const req: Record<string, unknown> = { result: fakeDb, onsuccess: null };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    },
  });

  try {
    const report = buildFlowSyncDemoReport({ skipImages: true });
    report.id = 'abort-held-idb-audit';
    report.slides = report.slides.map((s) => ({ ...s, imageDataUrl: VALID_1X1_PNG_DATA_URL }));
    const controller = new AbortController();

    const savePromise = saveAuditToVault(report, { signal: controller.signal });
    // Yield so openVaultDb resolves and the readwrite tx is actively queued/held
    await new Promise((r) => setTimeout(r, 15));
    const releaseFn = releasePendingTx as (() => void) | null;
    assert.ok(releaseFn, 'Expected IDB readwrite transaction to be open and held');

    controller.abort();
    await assert.rejects(savePromise, (err: unknown) => (err as { name?: string })?.name === 'AbortError');
    assert.equal(txAbortCalled, true, 'Must call tx.abort() on the held IDB transaction');

    // Even if the outer harness later releases the held lock, zero records may commit
    releaseFn();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(metaStoreMap.size, 0, 'Aborted write must commit zero rows in audit_meta');
    assert.equal(assetStoreMap.size, 0, 'Aborted write must commit zero rows in audit_assets');
    assert.equal(hasPendingVaultWrites(), false, 'Aborted write must roll back pending writes');
    const listed = await listAuditsFromVault();
    assert.equal(listed.length, 0);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    __resetVaultMemoryForTests();
  }
});

test('Defect 3: Legacy unversioned DECKSURGEON_VAULT_BACKUP restores, explicit unknown versions reject, 501-report backup splits into restorable parts, and prefix preflight rejects >25MB snapshots', () => {
  const sample = buildFlowSyncDemoReport({ skipImages: true });
  sample.id = 'legacy-audit-1';

  // Actual historical backup envelope (format + exportedAt + audits, NO schemaVersion)
  const legacyHistorical = JSON.stringify({
    format: 'DECKSURGEON_VAULT_BACKUP',
    exportedAt: '2026-01-15T12:00:00.000Z',
    audits: [sample],
  });
  const legacyRes = validateAndSanitizeImportPayload(legacyHistorical, legacyHistorical.length, new Set());
  assert.equal(legacyRes.ok, true);
  if (legacyRes.ok) {
    assert.equal(legacyRes.format, 'DECKSURGEON_VAULT_BACKUP');
    assert.equal(legacyRes.reports.length, 1);
  }

  // Explicit unsupported schemaVersion MUST still reject on both formatted and unformatted envelopes
  const badVer1 = JSON.stringify({
    format: 'DECKSURGEON_VAULT_BACKUP',
    schemaVersion: '2.0.0',
    exportedAt: '2026-01-15T12:00:00.000Z',
    audits: [sample],
  });
  assert.equal(validateAndSanitizeImportPayload(badVer1, badVer1.length, new Set()).ok, false);

  const badVer2 = JSON.stringify({
    schemaVersion: '2.0.0',
    audits: [sample],
  });
  assert.equal(validateAndSanitizeImportPayload(badVer2, badVer2.length, new Set()).ok, false);

  // 501-report backup: single envelope rejects (unified contract) while split exporter emits 2 restorable parts
  const fiveOhOne = Array.from({ length: 501 }, (_, idx) => ({
    ...sample,
    id: `bulk-${idx + 1}`,
    assetTitle: `Bulk Audit ${idx + 1}`,
  }));
  assert.throws(() => createPortableVaultBackupEnvelope(fiveOhOne), /bounded to 500/i);

  const parts = createBoundedVaultBackupParts(fiveOhOne, { prettyPrint: false });
  assert.equal(parts.length, 2);
  assert.equal(parts[0].envelope.audits.length, 500);
  assert.equal(parts[0].partIndex, 1);
  assert.equal(parts[0].totalParts, 2);
  assert.equal(parts[1].envelope.audits.length, 1);
  assert.equal(parts[1].partIndex, 2);
  assert.equal(parts[1].totalParts, 2);

  // Both emitted parts must independently restore cleanly
  const restore1 = validateAndSanitizeImportPayload(parts[0].json, parts[0].byteLength, new Set());
  assert.equal(restore1.ok, true);
  const restore2 = validateAndSanitizeImportPayload(parts[1].json, parts[1].byteLength, new Set());
  assert.equal(restore2.ok, true);

  // Bounded prefix preflight rejects a 30MB single snapshot BEFORE reading the full file
  const thirtyMb = 30 * 1024 * 1024;
  const snapshotPrefix = '{"format":"DECKSURGEON_SNAPSHOT","schemaVersion":"1.0.0","report":{';
  const preSnap = preflightImportFileHeader(thirtyMb, snapshotPrefix);
  assert.equal(preSnap.ok, false);
  if (!preSnap.ok) {
    assert.match(preSnap.error, /25MB/i);
  }

  const backupPrefix = '{"format":"DECKSURGEON_VAULT_BACKUP","schemaVersion":"1.0.0","audits":[';
  const preBackup = preflightImportFileHeader(thirtyMb, backupPrefix);
  assert.equal(preBackup.ok, true);
});

test('Defect 4: Malformed deductions fail closed instead of scoring 100, and Deep Forensic enforces 100% slide coverage', () => {
  const raw = buildValidRawAuditPayload();

  // Case 1: score: 1 with deductions: [null] MUST throw (not silently become 100)
  const withNullDeduction = structuredClone(raw) as Record<string, unknown>;
  (withNullDeduction.personas as Record<string, Record<string, unknown>>).cfo = {
    ...(withNullDeduction.personas as Record<string, Record<string, unknown>>).cfo,
    score: 1,
    deductions: [null],
  };
  assert.throws(
    () =>
      postProcessAuditOutput(withNullDeduction, {
        assetTitle: 'Test',
        assetType: 'landing_page',
        targetIcp: 'VP RevOps',
        primaryGoal: 'book_demos',
        analysisDepth: 'standard',
        slides: [
          {
            index: 0,
            label: 'Hero',
            imageDataUrl: null,
            naturalWidth: null,
            naturalHeight: null,
            extractedText: 'Hero copy',
            wordCount: 2,
          },
        ],
        enforceCoverage: true,
      }),
    /malformed/i
  );

  // Case 2: score: 40 with empty deductions [] MUST throw instead of inflating to 100
  const withEmptyDeductions = structuredClone(raw) as Record<string, unknown>;
  (withEmptyDeductions.personas as Record<string, Record<string, unknown>>).copywriter = {
    ...(withEmptyDeductions.personas as Record<string, Record<string, unknown>>).copywriter,
    score: 40,
    deductions: [],
  };
  assert.throws(
    () =>
      postProcessAuditOutput(withEmptyDeductions, {
        assetTitle: 'Test',
        assetType: 'landing_page',
        targetIcp: 'VP RevOps',
        primaryGoal: 'book_demos',
        analysisDepth: 'standard',
        slides: [
          {
            index: 0,
            label: 'Hero',
            imageDataUrl: null,
            naturalWidth: null,
            naturalHeight: null,
            extractedText: 'Hero copy',
            wordCount: 2,
          },
        ],
        enforceCoverage: true,
      }),
    /zero deductions/i
  );

  // Case 3: Deep Forensic on 5 slides with 14 pins on ONLY 3 slides MUST throw naming slides 4 and 5
  const fiveSlides = Array.from({ length: 5 }, (_, i) => ({
    index: i,
    label: `Slide ${i + 1}`,
    imageDataUrl: null,
    naturalWidth: null,
    naturalHeight: null,
    extractedText: `Content for slide ${i + 1}`,
    wordCount: 4,
  }));
  const deepRaw = structuredClone(raw) as Record<string, unknown>;
  const personas: Array<'cfo' | 'visitor' | 'copywriter'> = ['cfo', 'visitor', 'copywriter'];
  deepRaw.pins = Array.from({ length: 14 }, (_, idx) => ({
    id: `dp-${idx + 1}`,
    slideIndex: idx % 3, // Only covers slides 0, 1, 2 (omits slides 3 and 4)
    x: 12 + (idx % 5) * 18,
    y: 15 + Math.floor(idx / 5) * 28,
    persona: personas[idx % 3],
    severity: 'bleed',
    category: 'Clarity',
    title: `Deep Finding ${idx + 1}`,
    quotedWeakText: `Weak quote ${idx + 1}`,
    diagnosis: 'Specific forensic failure.',
    surgicalFix: `"Exact replacement ${idx + 1}"`,
    estimatedLiftPct: 10,
  }));

  assert.throws(
    () =>
      postProcessAuditOutput(deepRaw, {
        assetTitle: 'Deep 5-Slide Deck',
        assetType: 'pitch_deck',
        targetIcp: 'Seed VC',
        primaryGoal: 'raise_capital',
        analysisDepth: 'deep_forensic',
        slides: fiveSlides,
        enforceCoverage: true,
      }),
    /missing slide\(s\): 4, 5/i
  );

  // Distributing those 14 pins across ALL 5 slides passes
  (deepRaw.pins as Array<Record<string, unknown>>).forEach((p, idx) => {
    p.slideIndex = idx % 5;
  });
  const okDeep = postProcessAuditOutput(deepRaw, {
    assetTitle: 'Deep 5-Slide Deck',
    assetType: 'pitch_deck',
    targetIcp: 'Seed VC',
    primaryGoal: 'raise_capital',
    analysisDepth: 'deep_forensic',
    slides: fiveSlides,
    enforceCoverage: true,
  });
  assert.equal(okDeep.pins.length, 14);
});

test('Defect 5: Raw-ID conflict is detected before content deduplication and Blink confusion pins are restricted to Slide 1', () => {
  const raw = buildValidRawAuditPayload() as Record<string, unknown>;
  const twoSlides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Hero slide',
      wordCount: 2,
    },
    {
      index: 1,
      label: 'Slide 2',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Feature slide',
      wordCount: 2,
    },
  ];

  // Duplicate of Finding B reusing Finding A's raw ID MUST throw even though Finding B already exists
  const conflictRaw = structuredClone(raw) as Record<string, unknown>;
  const basePins = conflictRaw.pins as Array<Record<string, unknown>>;
  const dupOfBWithAsId = {
    ...basePins[1],
    id: basePins[0].id, // Steals Finding A's raw ID!
  };
  basePins.push(dupOfBWithAsId);
  assert.throws(
    () =>
      postProcessAuditOutput(conflictRaw, {
        assetTitle: 'Conflict Test',
        assetType: 'landing_page',
        targetIcp: 'VP RevOps',
        primaryGoal: 'book_demos',
        analysisDepth: 'standard',
        slides: twoSlides,
        enforceCoverage: false,
      }),
    /Ambiguous duplicate raw pin ID/i
  );

  // Slide-2 pin referenced in blinkTestVerdict.topConfusionPinIds MUST be excluded
  const slide2BlinkRaw = structuredClone(raw) as Record<string, unknown>;
  const pins2 = slide2BlinkRaw.pins as Array<Record<string, unknown>>;
  pins2[0].slideIndex = 0;
  pins2[1].slideIndex = 1; // Slide 2!
  (slide2BlinkRaw.blinkTestVerdict as Record<string, unknown>).topConfusionPinIds = [
    pins2[1].id,
    pins2[0].id,
  ];
  const processed = postProcessAuditOutput(slide2BlinkRaw, {
    assetTitle: 'Blink Scope Test',
    assetType: 'landing_page',
    targetIcp: 'VP RevOps',
    primaryGoal: 'book_demos',
    analysisDepth: 'standard',
    slides: twoSlides,
    enforceCoverage: false,
  });
  assert.deepEqual(processed.blinkTestVerdict.topConfusionPinIds, ['PIN-01']);
  assert.equal(processed.pins.find((p) => p.id === 'PIN-01')?.slideIndex, 0);
});

test('Defect 6: CSS-pixel resolveDisplayPinPositions separates adjacent mobile pins beyond combined radii while keeping desktop CTA locked', () => {
  const mkPin = (id: string, x: number, y: number): SurgicalPin => ({
    id,
    slideIndex: 0,
    x,
    y,
    persona: 'visitor',
    severity: 'bleed',
    category: 'Clarity',
    title: id,
    quotedWeakText: id,
    diagnosis: 'd',
    surgicalFix: 'f',
    estimatedLiftPct: 10,
  });

  // Reproduce 375px mobile viewport (slide ~335x188px) with two pins 5 percentage points apart vertically
  const mobilePins = [mkPin('PIN-01', 40, 45), mkPin('PIN-02', 40, 50)];
  const mobileLayout = resolveDisplayPinPositions(mobilePins, {
    imageWidthPx: 335,
    imageHeightPx: 188,
    pinDiameterPx: 30,
    selectedScale: 1.22,
    gapPx: 4,
  });

  // Canonical coordinates untouched
  assert.equal(mobilePins[0].y, 45);
  assert.equal(mobilePins[1].y, 50);
  assert.equal(mobileLayout[1].wasNudged, true);

  const dxPx = ((mobileLayout[1].displayX - mobileLayout[0].displayX) / 100) * 335;
  const dyPx = ((mobileLayout[1].displayY - mobileLayout[0].displayY) / 100) * 188;
  const centerDistPx = Math.hypot(dxPx, dyPx);
  // Combined radii with selected scale 1.22 is 18.3 + 15 = 33.3px; must exceed that with clearance!
  assert.ok(
    centerDistPx >= 36,
    `Expected mobile pin centers >= 36px apart, got ${centerDistPx.toFixed(1)}px`
  );

  // FlowSync desktop pins (890x500px) keep CTA Pin 3 anchored exactly at (21, 65)
  const flowSync = buildFlowSyncDemoReport({ skipImages: true });
  const slide0Pins = flowSync.pins.filter((p) => p.slideIndex === 0);
  const desktopLayout = resolveDisplayPinPositions(slide0Pins, {
    imageWidthPx: 890,
    imageHeightPx: 500,
    pinDiameterPx: 26,
    selectedScale: 1.22,
    gapPx: 4,
  });
  const ctaPos = desktopLayout.find((item) => item.pin.id === 'PIN-03');
  assert.ok(ctaPos);
  assert.equal(ctaPos.displayX, 21);
  assert.equal(ctaPos.displayY, 65);
  assert.equal(ctaPos.wasNudged, false);
});

test('Defect 8: Rejects an 86-byte PNG with intact chunks but invalid IHDR format field or bad CRC/zlib header', () => {
  // Build a real 86-byte PNG container with invalid colorType = 5 (illegal per ISO/IEC 15948)
  const bytes = Buffer.from(VALID_1X1_PNG_DATA_URL.split(',')[1], 'base64');
  assert.equal(isValidRasterDataUrl(VALID_1X1_PNG_DATA_URL), true);

  const badColorType = Buffer.from(bytes);
  badColorType[25] = 5; // Invalid PNG color type
  const badColorUrl = `data:image/png;base64,${badColorType.toString('base64')}`;
  assert.equal(isValidRasterDataUrl(badColorUrl), false);

  // Also test bad compression method with valid-looking container
  const badComp = Buffer.from(bytes);
  badComp[26] = 1; // Invalid PNG compression method (only 0 allowed)
  const badCompUrl = `data:image/png;base64,${badComp.toString('base64')}`;
  assert.equal(isValidRasterDataUrl(badCompUrl), false);

  // Also test corrupted IDAT CRC
  const badCrc = Buffer.from(bytes);
  badCrc[badCrc.length - 16] ^= 0xff;
  const badCrcUrl = `data:image/png;base64,${badCrc.toString('base64')}`;
  assert.equal(isValidRasterDataUrl(badCrcUrl), false);

  // Snapshot importer must reject the corrupted PNG and report Slide 1
  const demo = buildFlowSyncDemoReport({ skipImages: true });
  demo.slides[0].imageDataUrl = badColorUrl;
  const env = JSON.stringify(createPortableSnapshotEnvelope(demo));
  const res = validateAndSanitizeSnapshotImport(env, env.length, new Set());
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.match(res.error, /Slide 1/i);
  }
});

test('Defect 9: Multiline winner copy with blank lines, Setext ===/--- underlines, ATX #, and indented code cannot alter Markdown outline', () => {
  const d = buildFlowSyncDemoReport({ skipImages: true });
  const malicious = [
    'Opening line of copy',
    '',
    'Promoted Setext H1',
    '===',
    '',
    'Promoted Setext H2',
    '---',
    '',
    '# Injected ATX Heading',
    '    indented_code_block()',
    '1) ordered list item',
    'https://evil.example/payload',
  ].join('\n');

  d.assetTitle = 'Title\n===\nInjected';
  d.rewrites[0].customEditedCopy[1] = malicious;

  const winnersMd = generateWinnersMarkdown(d);
  const fullMd = generateFullPlaybookMarkdown(d);

  for (const doc of [winnersMd, fullMd]) {
    const docLines = doc.split('\n');
    // No unescaped Setext underline lines anywhere in the complete Markdown export
    assert.equal(
      docLines.some((line) => /^\s{0,3}(?:=+|-+)\s*$/.test(line)),
      false,
      'Markdown export must never contain raw Setext heading underlines'
    );
    // No injected ATX heading from user content
    assert.equal(
      docLines.some((line) => /^#+\s+Injected ATX Heading/.test(line)),
      false,
      'Markdown export must never contain user-injected ATX headings'
    );
    // No indented code block from 4 leading spaces
    assert.equal(
      docLines.some((line) => /^ {4,}indented_code_block/.test(line)),
      false,
      'Markdown export must neutralize 4-space indented code blocks'
    );
    // Escaped literal characters preserved
    assert.ok(doc.includes('\\=\\=\\='), 'Setext === must be backslash-escaped');
    assert.ok(doc.includes('\\# Injected ATX Heading'), 'ATX # must be backslash-escaped');
    assert.ok(doc.includes('https\\://evil.example/payload'), 'Bare URL must be neutralized');
  }
});

test('Re-audit Defect 3: Heavy >25 MiB single report auto-serializes to restorable 1-report DECKSURGEON_VAULT_BACKUP while oversized SNAPSHOT still rejects', () => {
  const heavy = buildFlowSyncDemoReport({ skipImages: true });
  // Create a valid PNG >3.3MB base64 repeated across 8 slides => >26 MiB single report
  const width = 1024;
  const height = 1024;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const mkChunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  // High-entropy pseudo-random pixels so deflate stays ~3.1MB raw (~4.2MB base64)
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  let seed = 0x12345678;
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width * 3; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[y * rowSize + 1 + x] = (seed >>> 24) & 0xff;
    }
  }
  const bigPng = Buffer.concat([
    sig,
    mkChunk('IHDR', ihdr),
    mkChunk('IDAT', zlib.deflateSync(raw, { level: 0 })),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  const bigDataUrl = `data:image/png;base64,${bigPng.toString('base64')}`;
  assert.ok(bigDataUrl.length > 4_000_000, 'Each slide PNG should be >4MB base64');

  heavy.slides = Array.from({ length: 7 }, (_, idx) => ({
    index: idx,
    label: `Slide ${idx + 1}`,
    imageDataUrl: bigDataUrl,
    naturalWidth: width,
    naturalHeight: height,
    extractedText: `Slide ${idx + 1} copy`,
    wordCount: 3,
  }));

  const exported = createRestorableReportExport(heavy);
  assert.equal(exported.format, 'DECKSURGEON_VAULT_BACKUP');
  assert.ok(exported.byteLength > 25 * 1024 * 1024, 'Exported report should exceed 25 MiB');

  // Prefix preflight MUST accept this exported >25 MiB backup envelope
  const pre = preflightImportFileHeader(exported.byteLength, exported.json.slice(0, 4096));
  assert.equal(pre.ok, true);

  // Full validator MUST round-trip the exported >25 MiB file cleanly
  const restored = validateAndSanitizeImportPayload(exported.json, exported.byteLength, new Set());
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.format, 'DECKSURGEON_VAULT_BACKUP');
    assert.equal(restored.reports.length, 1);
    assert.equal(restored.reports[0].slides.length, 7);
  }
});

test('Re-audit Defect 4: Multipart 501-report backup reconciles cross-part parentAuditId in BOTH import orders and across destination ID collisions', () => {
  const sample = buildFlowSyncDemoReport({ skipImages: true });
  const reports = Array.from({ length: 501 }, (_, idx) => ({
    ...structuredClone(sample),
    id: `mp-audit-${idx + 1}`,
    assetTitle: `Multipart Audit ${idx + 1}`,
    parentAuditId: idx === 0 ? 'mp-audit-501' : null, // Child in Part 1 references parent in Part 2!
  }));

  const parts = createBoundedVaultBackupParts(reports, { prettyPrint: false });
  assert.equal(parts.length, 2);
  assert.ok(parts[0].envelope.backupSetId);
  assert.equal(parts[0].envelope.backupSetId, parts[1].envelope.backupSetId);

  // Order A: Import Part 1 first, then Part 2, WITH a destination ID collision on 'mp-audit-501'
  const collidingExisting = {
    ...structuredClone(sample),
    id: 'mp-audit-501',
    assetTitle: 'Unrelated Existing Vault Audit',
    parentAuditId: null,
  };
  const part1A = validateAndSanitizeImportPayload(
    parts[0].json,
    parts[0].byteLength,
    new Set([collidingExisting.id])
  );
  assert.equal(part1A.ok, true);
  assert.ok(part1A.ok);
  const step1A = reconcileVaultParentLinks(part1A.reports, [collidingExisting]);
  const childAfterPart1A = step1A.reconciledIncoming.find((r) => r.assetTitle === 'Multipart Audit 1');
  assert.ok(childAfterPart1A);
  // MUST NOT falsely link to unrelated collidingExisting!
  assert.equal(childAfterPart1A.parentAuditId, null);
  assert.equal(childAfterPart1A.importProvenance?.unresolvedParentId, 'mp-audit-501');

  const vaultAfterPart1A = [...step1A.reconciledIncoming, collidingExisting];
  const part2A = validateAndSanitizeImportPayload(
    parts[1].json,
    parts[1].byteLength,
    new Set(vaultAfterPart1A.map((r) => r.id))
  );
  assert.equal(part2A.ok, true);
  assert.ok(part2A.ok);
  const step2A = reconcileVaultParentLinks(part2A.reports, vaultAfterPart1A);
  const importedParentA = step2A.reconciledIncoming[0];
  assert.notEqual(importedParentA.id, 'mp-audit-501', 'Colliding parent must be remapped to a fresh ID');
  const updatedChildA = step2A.updatedExisting.find((r) => r.assetTitle === 'Multipart Audit 1');
  assert.ok(updatedChildA, 'Child imported in Part 1 must be updated when Part 2 arrives');
  assert.equal(updatedChildA.parentAuditId, importedParentA.id);

  // Order B: Import Part 2 first (with collision on mp-audit-501), then Part 1
  const part2B = validateAndSanitizeImportPayload(
    parts[1].json,
    parts[1].byteLength,
    new Set([collidingExisting.id])
  );
  assert.equal(part2B.ok, true);
  assert.ok(part2B.ok);
  const step1B = reconcileVaultParentLinks(part2B.reports, [collidingExisting]);
  const importedParentB = step1B.reconciledIncoming[0];
  assert.notEqual(importedParentB.id, 'mp-audit-501');

  const vaultAfterPart2B = [...step1B.reconciledIncoming, collidingExisting];
  const part1B = validateAndSanitizeImportPayload(
    parts[0].json,
    parts[0].byteLength,
    new Set(vaultAfterPart2B.map((r) => r.id))
  );
  assert.equal(part1B.ok, true);
  assert.ok(part1B.ok);
  const step2B = reconcileVaultParentLinks(part1B.reports, vaultAfterPart2B);
  const childB = step2B.reconciledIncoming.find((r) => r.assetTitle === 'Multipart Audit 1');
  assert.ok(childB);
  assert.equal(childB.parentAuditId, importedParentB.id);
});

test('Re-audit Defect 5: Strict finite numeric JSON validation rejects string/boolean/null numbers and inconsistent zero-deduction scores', () => {
  const slides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Sample text',
      wordCount: 2,
    },
  ];
  const ctx = {
    assetTitle: 'Strict Numeric Validation',
    assetType: 'raw_copy' as const,
    targetIcp: 'CFOs',
    primaryGoal: 'book_demos' as const,
    analysisDepth: 'standard' as const,
    slides,
    minPins: 2,
  };

  // Persona score as string "1" MUST reject
  const strScore = buildValidRawAuditPayload();
  (strScore.personas.cfo as Record<string, unknown>).score = '1';
  assert.throws(() => postProcessAuditOutput(strScore, ctx), /numeric score/i);

  // Persona score as boolean false MUST reject
  const boolScore = buildValidRawAuditPayload();
  (boolScore.personas.visitor as Record<string, unknown>).score = false;
  assert.throws(() => postProcessAuditOutput(boolScore, ctx), /numeric score/i);

  // Zero deductions with score: 98 MUST reject (not silently coerce to 100)
  const zeroDeduct98 = buildValidRawAuditPayload();
  zeroDeduct98.personas.cfo.score = 98;
  zeroDeduct98.personas.cfo.deductions = [];
  assert.throws(() => postProcessAuditOutput(zeroDeduct98, ctx), /zero deductions/i);

  // Zero deductions with uncapped score: 100 IS valid
  const zeroDeduct100 = buildValidRawAuditPayload();
  zeroDeduct100.personas.cfo.score = 100;
  zeroDeduct100.personas.cfo.deductions = [];
  const res100 = postProcessAuditOutput(zeroDeduct100, ctx);
  assert.equal(res100.personas.cfo.score, 100);

  // Pin with x: null or y: false or slideIndex: null MUST reject
  const nullPinX = buildValidRawAuditPayload();
  (nullPinX.pins[0] as Record<string, unknown>).x = null;
  assert.throws(() => postProcessAuditOutput(nullPinX, ctx), /invalid x coordinate/i);

  const boolPinY = buildValidRawAuditPayload();
  (boolPinY.pins[0] as Record<string, unknown>).y = false;
  assert.throws(() => postProcessAuditOutput(boolPinY, ctx), /invalid y coordinate/i);

  const nullPinSlide = buildValidRawAuditPayload();
  (nullPinSlide.pins[0] as Record<string, unknown>).slideIndex = null;
  assert.throws(() => postProcessAuditOutput(nullPinSlide, ctx), /invalid slideIndex/i);

  // Rewrite with non-numeric slideIndex MUST reject
  const strRwSlide = buildValidRawAuditPayload();
  (strRwSlide.rewrites[0] as Record<string, unknown>).slideIndex = '0';
  assert.throws(() => postProcessAuditOutput(strRwSlide, ctx), /invalid slideIndex/i);

  // Objection with string or boolean killProbabilityPct MUST reject
  const strKill = buildValidRawAuditPayload();
  (strKill.objections[0] as Record<string, unknown>).killProbabilityPct = '85';
  assert.throws(() => postProcessAuditOutput(strKill, ctx), /killProbabilityPct/i);

  const boolKill = buildValidRawAuditPayload();
  (boolKill.objections[0] as Record<string, unknown>).killProbabilityPct = false;
  assert.throws(() => postProcessAuditOutput(boolKill, ctx), /killProbabilityPct/i);
});

test('Re-audit Defect 6: Duplicate raw pin ID beyond Standard cap (15th pin) throws and cross-slide rewrite linkedPinId is cleared', () => {
  const twoSlides = [
    {
      index: 0,
      label: 'Slide 1',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Hero slide',
      wordCount: 2,
    },
    {
      index: 1,
      label: 'Slide 2',
      imageDataUrl: null,
      naturalWidth: null,
      naturalHeight: null,
      extractedText: 'Pricing slide',
      wordCount: 2,
    },
  ];

  // 15th pin in Standard mode (cap = 14) reusing Pin 1's raw ID for a distinct finding MUST throw
  const raw15 = buildValidRawAuditPayload();
  raw15.pins = Array.from({ length: 15 }, (_, idx) => ({
    id: idx === 14 ? 'RAW-1' : `RAW-${idx + 1}`,
    slideIndex: idx % 2,
    x: 10 + (idx % 5) * 18,
    y: 12 + Math.floor(idx / 5) * 24,
    persona: idx % 3 === 0 ? 'cfo' : idx % 3 === 1 ? 'visitor' : 'copywriter',
    severity: 'bleed',
    category: `Cat ${idx + 1}`,
    title: `Distinct Finding #${idx + 1}`,
    quotedWeakText: `Distinct quote #${idx + 1}`,
    diagnosis: `Diagnosis #${idx + 1}`,
    surgicalFix: `Fix #${idx + 1}`,
    estimatedLiftPct: 10,
  }));
  raw15.blinkTestVerdict.topConfusionPinIds = ['RAW-1'];
  raw15.rewrites[0].linkedPinId = 'RAW-1';

  assert.throws(
    () =>
      postProcessAuditOutput(raw15, {
        assetTitle: '15th Pin Conflict',
        assetType: 'landing_page',
        targetIcp: 'VP RevOps',
        primaryGoal: 'book_demos',
        analysisDepth: 'standard',
        slides: twoSlides,
      }),
    /Ambiguous duplicate raw pin ID/i
  );

  // Cross-slide rewrite: Slide-2 rewrite referencing a Slide-1 pin MUST clear linkedPinId and keep slideIndex === 1
  const crossSlide = buildValidRawAuditPayload();
  crossSlide.pins[0].slideIndex = 0;
  crossSlide.pins[1].slideIndex = 1;
  crossSlide.rewrites[0].slideIndex = 1; // Explicit Slide 2
  crossSlide.rewrites[0].linkedPinId = crossSlide.pins[0].id; // Points to Slide 1 pin!

  const processed = postProcessAuditOutput(crossSlide, {
    assetTitle: 'Cross Slide Rewrite',
    assetType: 'landing_page',
    targetIcp: 'VP RevOps',
    primaryGoal: 'book_demos',
    analysisDepth: 'standard',
    slides: twoSlides,
    minPins: 2,
  });
  assert.equal(processed.rewrites[0].slideIndex, 1);
  assert.equal(processed.rewrites[0].linkedPinId, null);
});

test('Re-audit Defect 7: PNG RFC 1950/1951 validator rejects 69-byte corrupt RGB PNG and bad filter/Adler-32 while accepting valid RGBA transparent and Adam7 PNGs', () => {
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const mkChunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // 1. Reproduce exact 69-byte corrupt RGB PNG (valid CRC, valid 0x78 0x9c zlib header, INVALID stored block lengths)
  const ihdr1x1Rgb = Buffer.alloc(13);
  ihdr1x1Rgb.writeUInt32BE(1, 0);
  ihdr1x1Rgb.writeUInt32BE(1, 4);
  ihdr1x1Rgb[8] = 8;
  ihdr1x1Rgb[9] = 2; // RGB
  const badStoredZlib = Buffer.from([0x78, 0x9c, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const corrupt69 = Buffer.concat([
    sig,
    mkChunk('IHDR', ihdr1x1Rgb),
    mkChunk('IDAT', badStoredZlib),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(corrupt69.length, 69);
  assert.equal(validateRasterBinaryPayload(new Uint8Array(corrupt69), 'png'), null);
  const corrupt69Url = `data:image/png;base64,${corrupt69.toString('base64')}`;
  assert.equal(isValidRasterDataUrl(corrupt69Url), false);

  // 2. Reject valid zlib stream containing illegal PNG scanline filter byte = 7
  const badFilterRaw = Buffer.from([7, 255, 0, 0]); // filter 7 is illegal (must be 0..4)
  const badFilterPng = Buffer.concat([
    sig,
    mkChunk('IHDR', ihdr1x1Rgb),
    mkChunk('IDAT', zlib.deflateSync(badFilterRaw)),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(validateRasterBinaryPayload(new Uint8Array(badFilterPng), 'png'), null);

  // 3. Reject valid DEFLATE with corrupted Adler-32 trailer
  const goodZlib = zlib.deflateSync(Buffer.from([0, 255, 0, 0]));
  goodZlib[goodZlib.length - 1] ^= 0xff;
  const badAdlerPng = Buffer.concat([
    sig,
    mkChunk('IHDR', ihdr1x1Rgb),
    mkChunk('IDAT', goodZlib),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(validateRasterBinaryPayload(new Uint8Array(badAdlerPng), 'png'), null);

  // 4. ACCEPT legitimate 1x1 fully transparent RGBA PNG (alpha = 0)
  assert.equal(isValidRasterDataUrl(VALID_1X1_PNG_DATA_URL), true);

  // 5. ACCEPT valid Adam7 interlaced 4x4 RGB PNG
  const ihdrAdam7 = Buffer.alloc(13);
  ihdrAdam7.writeUInt32BE(4, 0);
  ihdrAdam7.writeUInt32BE(4, 4);
  ihdrAdam7[8] = 8;
  ihdrAdam7[9] = 2; // RGB
  ihdrAdam7[12] = 1; // Adam7 interlace!
  const adam7Raw = Buffer.alloc(4 + 4 + 7 + 14 + 26, 0);
  const adam7Png = Buffer.concat([
    sig,
    mkChunk('IHDR', ihdrAdam7),
    mkChunk('IDAT', zlib.deflateSync(adam7Raw)),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.deepEqual(validateRasterBinaryPayload(new Uint8Array(adam7Png), 'png'), {
    width: 4,
    height: 4,
    format: 'png',
  });
});

test('Re-audit Defect 8: Bare CR (\\r) cannot split Markdown GFM tables and ftp:// / mailto: autolinks are escaped', () => {
  const report = buildFlowSyncDemoReport({ skipImages: true });
  report.personas.cfo.headlineVerdict = 'Line A\r| FakeRow | 99/100 | Injected |';
  report.personas.cfo.biggestDealbreaker = 'Check ftp://example.invalid/quarterly and mailto:test@example.com';

  const playbook = generateFullPlaybookMarkdown(report);
  const lines = playbook.split('\n');
  // Find the Persona Scorecard table lines (contiguous lines starting with '| ')
  const startIdx = lines.findIndex((l) => l.startsWith('| Persona | Score |'));
  assert.ok(startIdx >= 0);
  const tableLines: string[] = [];
  for (let i = startIdx; i < lines.length && lines[i].startsWith('|'); i++) {
    tableLines.push(lines[i]);
  }
  // Must be EXACTLY 5 rows: header + separator + 3 personas (ZERO injected rows from bare \r)
  assert.equal(tableLines.length, 5, `Expected 5 GFM table rows, got ${tableLines.length}`);
  assert.equal(playbook.includes('\r'), false, 'Markdown output must never contain bare CR characters');

  // Verify ftp:// and mailto: autolinks are escaped
  assert.equal(playbook.includes('ftp://example.invalid'), false);
  assert.ok(playbook.includes('ftp\\://example.invalid/quarterly'));
  assert.equal(playbook.includes('mailto:test@example.com'), false);
  assert.ok(playbook.includes('mailto\\:test\\@example.com'));
});

test('Re-audit Defect 10: getVaultDurabilitySummary accurately distinguishes session-only fallback from durable IndexedDB reports', async () => {
  __resetVaultMemoryForTests();
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new Error('SecurityError: IndexedDB blocked');
    },
  });

  try {
    const demo = buildFlowSyncDemoReport({ skipImages: true });
    await saveAuditToVault(demo);
    const summary = getVaultDurabilitySummary([demo.id]);
    assert.equal(summary.mode, 'memory_fallback');
    assert.equal(summary.durableCount, 0);
    assert.equal(summary.sessionOnlyCount, 1);
    assert.equal(summary.pendingCount, 0);
    assert.equal(summary.sessionOnlyIds.includes(demo.id), true);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    __resetVaultMemoryForTests();
  }
});

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

test('Re-audit Defect 1: shouldAckAndClearSavedOperation refuses ack-saved on memory_fallback or pending Vault writes', () => {
  assert.equal(
    shouldAckAndClearSavedOperation({ mode: 'memory_fallback', warning: 'Blocked' }, false),
    false,
    'Blocked IndexedDB memory fallback must NEVER send ack-saved or drop recovery handle'
  );
  assert.equal(
    shouldAckAndClearSavedOperation({ mode: 'indexeddb', warning: null }, true),
    false,
    'Pending Vault writes must prevent premature ack-saved'
  );
  assert.equal(
    shouldAckAndClearSavedOperation({ mode: 'indexeddb', warning: null }, false),
    true,
    'Clean durable IndexedDB commit with zero pending writes may send ack-saved'
  );
});

test('Re-audit Defect 2 & 3: multi-op pending store preserves overlapping ops, truncated claim JSON, retryable 409, and unconfirmed cancels', () => {
  const storage = createMemoryStorage();

  // Legacy v1 migration works alongside new v2 operations
  storage.setItem(
    LEGACY_PENDING_OP_STORAGE_KEY,
    JSON.stringify({
      operationId: 'op_legacy_tab_1',
      quotaToken: 'qt.1',
      assetTitle: 'Legacy Deck',
      createdAt: '2026-12-01T00:00:00.000Z',
    })
  );

  // Adding a second tab's operation must NOT overwrite the first
  upsertPendingOperation(storage, {
    operationId: 'op_second_tab_2',
    quotaToken: 'qt.2',
    assetTitle: 'Second Deck',
    intent: 'claim',
    createdAt: '2026-12-02T00:00:00.000Z',
  });
  const allOps = readPendingOperations(storage);
  assert.equal(allOps.length, 2);
  assert.deepEqual(
    allOps.map((o) => o.operationId),
    ['op_legacy_tab_1', 'op_second_tab_2']
  );

  // Removing one op preserves the sibling op
  removePendingOperation(storage, 'op_legacy_tab_1');
  assert.deepEqual(
    readPendingOperations(storage).map((o) => o.operationId),
    ['op_second_tab_2']
  );

  // Truncated HTTP 200 claim JSON body MUST classify as retry_later (NEVER drop_terminal!)
  const truncated = parseStrictJsonObject('{"operationId":"op_1","report":{"id":"a"');
  assert.equal(truncated.parseOk, false);
  assert.equal(
    classifyClaimHttpOutcome({ status: 200, parseOk: truncated.parseOk, data: truncated.data }).action,
    'retry_later'
  );

  // Retryable 409 running and 503 MUST classify as retry_later
  assert.equal(
    classifyClaimHttpOutcome({ status: 409, parseOk: true, data: { running: true, retryable: true } })
      .action,
    'retry_later'
  );
  assert.equal(
    classifyClaimHttpOutcome({ status: 503, parseOk: true, data: { error: 'busy' } }).action,
    'retry_later'
  );

  // Definitive typed terminal responses (404, 410, 409 aborted) with matching operationId classify as drop_terminal
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_1',
      status: 404,
      parseOk: true,
      data: { operationId: 'op_1', terminal: 'not_found', error: 'not found' },
    }).action,
    'drop_terminal'
  );
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_1',
      status: 409,
      parseOk: true,
      data: { operationId: 'op_1', terminal: 'aborted', aborted: true },
    }).action,
    'drop_terminal'
  );

  // Cancel classification: 500 or truncated response MUST be 'unconfirmed' (NEVER 'confirmed_aborted'!)
  assert.equal(
    classifyCancelHttpOutcome({ status: 500, parseOk: true, data: { error: 'fail' } }).action,
    'unconfirmed'
  );
  assert.equal(
    classifyCancelHttpOutcome({ status: 200, parseOk: false, data: {} }).action,
    'unconfirmed'
  );
  assert.equal(
    classifyCancelHttpOutcome({
      status: 200,
      parseOk: true,
      data: { aborted: true, alreadyCommitted: false },
    }).action,
    'confirmed_aborted'
  );
  assert.equal(
    classifyCancelHttpOutcome({
      status: 200,
      parseOk: true,
      data: {
        aborted: false,
        alreadyCommitted: true,
        report: buildFlowSyncDemoReport({ skipImages: true }),
      },
    }).action,
    'recover_committed'
  );
});

test('Re-audit Defect 5: deduplicateImportedReportsAgainstLiveVault allocates distinct IDs for overlapping same-ID imports while preserving provenance', () => {
  const baseA = buildFlowSyncDemoReport({ skipImages: true });
  baseA.id = 'audit-shared-source-id';
  baseA.assetTitle = 'Import Alpha';
  const baseB = buildFlowSyncDemoReport({ skipImages: true });
  baseB.id = 'audit-shared-source-id';
  baseB.assetTitle = 'Import Beta';

  // First import commits against empty live Vault -> keeps original ID
  const liveVaultIds = new Set<string>();
  const batch1 = deduplicateImportedReportsAgainstLiveVault([baseA], liveVaultIds);
  assert.equal(batch1[0].id, 'audit-shared-source-id');
  liveVaultIds.add(batch1[0].id);

  // Overlapping second import arrives with same pre-allocated source ID -> gets fresh distinct ID
  const batch2 = deduplicateImportedReportsAgainstLiveVault([baseB], liveVaultIds);
  assert.notEqual(batch2[0].id, batch1[0].id, 'Second overlapping import must get a distinct destination ID');
  assert.ok(batch2[0].assetTitle.includes('Import Beta'));
  assert.equal(batch2[0].importProvenance?.originalId, 'audit-shared-source-id');
});

test('Re-audit Defect 6: 4096x2048 16-bit RGBA PNG (>64 MiB scanlines) flags deferredLargePng, validates valid stream, rejects corrupt stream, and fails closed without DecompressionStream', async () => {
  const zlib = await import('node:zlib');

  function makeChunk(type: string, data: Buffer): Buffer {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    let c = 0xffffffff;
    for (let i = 0; i < crcInput.length; i++) {
      c ^= crcInput[i];
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  // 4096 x 2048 16-bit RGBA: 2048 * (1 + 4096 * 8) = 67,110,912 bytes (> 64 MiB), while w*h*4 = 33,554,432 (<= 64 MiB)
  const width = 4096;
  const height = 2048;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16; // 16-bit depth
  ihdr[9] = 6; // RGBA color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Build valid compressed IDAT (all-zero scanlines compress down to ~65 KiB!)
  const rawValid = Buffer.alloc(height * (1 + width * 8), 0);
  const validIdat = zlib.deflateSync(rawValid);
  const valid16BitPng = new Uint8Array(
    Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', validIdat), makeChunk('IEND', Buffer.alloc(0))])
  );

  // Build corrupt 16-bit RGBA PNG (valid header + CRC + zlib header, but truncated/short scanline stream)
  const shortIdat = zlib.deflateSync(Buffer.alloc(1024, 0));
  const corrupt16BitPng = new Uint8Array(
    Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', shortIdat), makeChunk('IEND', Buffer.alloc(0))])
  );

  // Both MUST flag deferredLargePng: true (even though w*h*4 = 32 MiB < 64 MiB!)
  const validDetailed = validateRasterBinaryPayloadDetailed(valid16BitPng, 'png', valid16BitPng.length);
  assert.ok(validDetailed.dims);
  assert.equal(validDetailed.deferredLargePng, true);
  assert.equal(validDetailed.uncompressedScanlineBytes, 67_110_912);

  const corruptDetailed = validateRasterBinaryPayloadDetailed(corrupt16BitPng, 'png', corrupt16BitPng.length);
  assert.ok(corruptDetailed.dims);
  assert.equal(corruptDetailed.deferredLargePng, true);

  // Async streaming verifier MUST pass the valid 16-bit RGBA PNG and REJECT the corrupt one
  assert.equal(await validateLargePngStreamAsync(valid16BitPng), true);
  assert.equal(await validateLargePngStreamAsync(corrupt16BitPng), false);

  // Missing DecompressionStream MUST fail closed (false), never silently pass!
  const origDS = (globalThis as { DecompressionStream?: unknown }).DecompressionStream;
  try {
    (globalThis as { DecompressionStream?: unknown }).DecompressionStream = undefined;
    assert.equal(await validateLargePngStreamAsync(valid16BitPng), false);
  } finally {
    (globalThis as { DecompressionStream?: unknown }).DecompressionStream = origDS;
  }
});

test('Re-audit Defect 8: verifyMultimodalReceiptEvidence rejects empty quotes, generic advice, and swapped slides, and passes exact slide-matched pixel quotes', () => {
  const markers = generateRunMarkers();

  // 1. Offline negative control: empty quotedWeakText + generic buzzwords in diagnosis/surgicalFix MUST FAIL
  const negativeControl = {
    pins: [
      {
        slideIndex: 0,
        title: 'Enterprise synergy buzzword',
        quotedWeakText: '',
        diagnosis: `Replace synergy and ${markers.slide1Brand} with concrete proof`,
        surgicalFix: 'Rewrite headline cleanly',
      },
      {
        slideIndex: 1,
        title: 'Seed TAM claim',
        quotedWeakText: '',
        diagnosis: `Fake TAM and ${markers.slide2Brand} seed ask without milestones`,
        surgicalFix: 'Add bottom-up TAM math',
      },
    ],
  };
  const negRes = verifyMultimodalReceiptEvidence(negativeControl, markers);
  assert.equal(negRes.passed, false, 'Empty quotedWeakText negative control MUST fail');
  assert.equal(negRes.slide1EvidenceMatched, false);
  assert.equal(negRes.slide2EvidenceMatched, false);

  // 2. Swapped slides (Slide 1 marker only quoted on Slide 2 and vice versa) MUST FAIL
  const swapped = {
    pins: [
      { slideIndex: 0, quotedWeakText: `${markers.slide2Brand}: ${markers.slide2Tam}` },
      { slideIndex: 1, quotedWeakText: `${markers.slide1Brand} PLATFORM ${markers.slide1Price}` },
    ],
  };
  assert.equal(verifyMultimodalReceiptEvidence(swapped, markers).passed, false, 'Swapped slides MUST fail');

  // 3. Cross-slide contamination (identical quotations containing BOTH slides' markers) MUST FAIL
  const contaminatedQuote = `${markers.slide1Brand} ${markers.slide1Price} / ${markers.slide2Brand} ${markers.slide2Tam}`;
  const contaminated = {
    pins: [
      { slideIndex: 0, quotedWeakText: contaminatedQuote },
      { slideIndex: 1, quotedWeakText: contaminatedQuote },
    ],
  };
  const contRes = verifyMultimodalReceiptEvidence(contaminated, markers);
  assert.equal(contRes.passed, false, 'Identical cross-slide contaminated quotes MUST fail');
  assert.equal(contRes.crossSlideContamination, true);

  // 4. Exact slide-matched non-empty quotedWeakText MUST PASS
  const valid = {
    pins: [
      { slideIndex: 0, quotedWeakText: `${markers.slide1Brand} PLATFORM PRICED AT ${markers.slide1Price}` },
      { slideIndex: 1, quotedWeakText: `${markers.slide2Brand}: ${markers.slide2Tam}` },
    ],
  };
  const validRes = verifyMultimodalReceiptEvidence(valid, markers);
  assert.equal(validRes.passed, true);
  assert.equal(validRes.slide1EvidenceMatched, true);
  assert.equal(validRes.slide2EvidenceMatched, true);
  assert.equal(validRes.crossSlideContamination, false);
});

test('Priority 3: Atomic per-operation v3 keys isolate concurrent tabs, migrate v1/v2, enforce cancel-wins, and classify truncated POST /api/audit outcomes', () => {
  const backing = new Map<string, string>();
  const sharedStorage: StorageLike = {
    get length() {
      return backing.size;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    getItem(k: string) {
      return backing.has(k) ? backing.get(k)! : null;
    },
    setItem(k: string, v: string) {
      backing.set(k, v);
    },
    removeItem(k: string) {
      backing.delete(k);
    },
  };

  // Seed legacy v2 shared map and verify transparent migration to disjoint v3 keys
  backing.set(
    PENDING_OPS_STORAGE_KEY,
    JSON.stringify({
      op_legacy_v2_1111: {
        operationId: 'op_legacy_v2_1111',
        quotaToken: 'tok-v2',
        assetTitle: 'Legacy V2 Audit',
        intent: 'claim',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    })
  );

  const migrated = readPendingOperations(sharedStorage);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].operationId, 'op_legacy_v2_1111');
  assert.equal(backing.has(PENDING_OPS_STORAGE_KEY), false, 'Legacy v2 map should be cleaned after migration');
  assert.equal(backing.has(`${PENDING_OP_KEY_PREFIX}op_legacy_v2_1111`), true);

  // Two concurrent tabs write distinct operations -> disjoint keys never clobber each other
  upsertPendingOperation(sharedStorage, {
    operationId: 'op_tab_alpha_1111',
    quotaToken: 'tok-a',
    assetTitle: 'Tab Alpha Deck',
    intent: 'pending_audit',
    createdAt: '2026-12-02T01:00:00.000Z',
  });
  upsertPendingOperation(sharedStorage, {
    operationId: 'op_tab_beta_2222',
    quotaToken: 'tok-b',
    assetTitle: 'Tab Beta Deck',
    intent: 'pending_audit',
    createdAt: '2026-12-02T01:00:01.000Z',
  });
  assert.equal(backing.has(`${PENDING_OP_KEY_PREFIX}op_tab_alpha_1111`), true);
  assert.equal(backing.has(`${PENDING_OP_KEY_PREFIX}op_tab_beta_2222`), true);
  assert.equal(readPendingOperations(sharedStorage).length, 3);

  // Cancel-wins invariant: Tab A writes 'cancel' -> Tab B attempting to write 'claim' CANNOT downgrade it
  upsertPendingOperation(sharedStorage, {
    operationId: 'op_tab_alpha_1111',
    quotaToken: 'tok-a',
    assetTitle: 'Tab Alpha Deck',
    intent: 'cancel',
    createdAt: '2026-12-02T01:00:00.000Z',
  });
  const attemptedDowngrade = upsertPendingOperation(sharedStorage, {
    operationId: 'op_tab_alpha_1111',
    quotaToken: 'tok-a',
    assetTitle: 'Tab Alpha Deck',
    intent: 'claim',
    createdAt: '2026-12-02T01:00:00.000Z',
  });
  assert.equal(attemptedDowngrade?.intent, 'cancel', 'Cancel intent must win over sibling claim attempt');
  assert.equal(readPendingOperation(sharedStorage, 'op_tab_alpha_1111')?.intent, 'cancel');

  // Explicit allowCancelOverride (only after server confirms alreadyCommitted) upgrades intent cleanly
  const explicitOverride = upsertPendingOperation(
    sharedStorage,
    {
      operationId: 'op_tab_alpha_1111',
      quotaToken: 'tok-a',
      assetTitle: 'Tab Alpha Deck',
      intent: 'claim',
      createdAt: '2026-12-02T01:00:00.000Z',
    },
    { allowCancelOverride: true }
  );
  assert.equal(explicitOverride?.intent, 'claim');

  // Removing one key never affects sibling keys
  removePendingOperation(sharedStorage, 'op_tab_alpha_1111');
  assert.equal(readPendingOperation(sharedStorage, 'op_tab_beta_2222')?.assetTitle, 'Tab Beta Deck');

  // Strict initial POST /api/audit outcome classification
  const truncated200 = parseStrictJsonObject('{"ready":true,"operationId":"op_cut');
  assert.deepEqual(
    classifyInitialAuditHttpOutcome({ status: 200, ...truncated200 }),
    { action: 'reconcile_pending', reason: 'truncated_or_invalid_json' }
  );
  assert.deepEqual(
    classifyInitialAuditHttpOutcome({
      status: 200,
      parseOk: true,
      data: { ready: true, operationId: 'op_ready_1234' },
    }),
    { action: 'ready_to_claim', operationId: 'op_ready_1234' }
  );
  assert.deepEqual(
    classifyInitialAuditHttpOutcome({
      status: 409,
      parseOk: true,
      data: { inProgress: true, error: 'Already running' },
    }),
    { action: 'reconcile_pending', reason: 'in_progress' }
  );
  assert.equal(
    classifyInitialAuditHttpOutcome({
      status: 409,
      parseOk: true,
      data: { aborted: true, error: 'Cancelled' },
    }).action,
    'aborted'
  );
  assert.equal(
    classifyInitialAuditHttpOutcome({
      status: 402,
      parseOk: true,
      data: { limitReached: true, error: 'Limit reached' },
    }).action,
    'limit_reached'
  );
});

test('Priority 4: mergeRecoveredReportWithLocal preserves newer local edits (proof checkoffs, custom copy, angle selection, re-rolls, Blink Test) and is idempotent', () => {
  const serverBase = buildFlowSyncDemoReport({ skipImages: true });
  serverBase.createdAt = '2026-12-02T10:00:00.000Z';
  serverBase.updatedAt = '2026-12-02T10:00:00.000Z';
  serverBase.slides[0].imageDataUrl = VALID_1X1_PNG_DATA_URL;
  serverBase.slides[0].naturalWidth = 1280;
  serverBase.slides[0].naturalHeight = 720;

  // Local copy has user edits made after initial recovery (while in memory_fallback)
  const localEdited = structuredClone(serverBase);
  localEdited.updatedAt = '2026-12-02T10:05:00.000Z';
  localEdited.slides[0].imageDataUrl = null; // Simulate missing image in a partial copy
  localEdited.objections[0].proofAssetCompleted = true;
  localEdited.rewrites[0].selectedAngleRank = 3;
  localEdited.rewrites[0].customEditedCopy = {
    1: null,
    2: null,
    3: 'Custom Surgical Headline Edited Locally',
  };
  localEdited.rewrites[0].angles = [
    { ...localEdited.rewrites[0].angles[0], rewrittenCopy: `Rerolled 1: ${localEdited.rewrites[0].angles[0].rewrittenCopy}` },
    { ...localEdited.rewrites[0].angles[1], rewrittenCopy: `Rerolled 2: ${localEdited.rewrites[0].angles[1].rewrittenCopy}` },
    { ...localEdited.rewrites[0].angles[2], rewrittenCopy: `Rerolled 3: ${localEdited.rewrites[0].angles[2].rewrittenCopy}` },
  ];
  localEdited.lastBlinkTestSession = {
    completedAt: '2026-12-02T10:04:00.000Z',
    userWhatAnswer: 'RevOps CRM sync',
    userWhoAnswer: 'VP of RevOps',
    userWhyAnswer: 'Eliminates manual CSV exports',
    gutChecks: {
      sellsClear: 'yes',
      buyerObvious: 'yes',
      proofVisible: 'no',
    },
  };

  const mergedOnce = mergeRecoveredReportWithLocal(serverBase, localEdited);
  assert.equal(mergedOnce.objections[0].proofAssetCompleted, true, 'Proof checkoff must survive recovery');
  assert.equal(mergedOnce.rewrites[0].selectedAngleRank, 3, 'Selected rewrite angle must survive recovery');
  assert.equal(
    mergedOnce.rewrites[0].customEditedCopy[3],
    'Custom Surgical Headline Edited Locally',
    'Custom edited rewrite copy must survive recovery'
  );
  assert.ok(mergedOnce.rewrites[0].angles[0].rewrittenCopy.startsWith('Rerolled 1:'));
  assert.equal(mergedOnce.lastBlinkTestSession?.userWhatAnswer, 'RevOps CRM sync');
  assert.equal(
    mergedOnce.slides[0].imageDataUrl,
    VALID_1X1_PNG_DATA_URL,
    'Missing slide imageDataUrl must be restored from server report'
  );

  // Repeated recovery merge MUST be completely idempotent
  const mergedTwice = mergeRecoveredReportWithLocal(serverBase, mergedOnce);
  assert.deepEqual(mergedTwice, mergedOnce);
});

test('Priority 6: RecoveryRetryScheduler enforces single active timer and cancels synchronously on dispose with zero post-dispose callbacks', () => {
  type FakeTimer = { id: number; fn: () => void; cleared: boolean };
  let nextId = 1;
  const timers: FakeTimer[] = [];

  const scheduler = new RecoveryRetryScheduler({
    setTimeoutFn: (fn) => {
      const entry: FakeTimer = { id: nextId++, fn, cleared: false };
      timers.push(entry);
      return entry.id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (handle) => {
      const id = handle as unknown as number;
      const found = timers.find((t) => t.id === id);
      if (found) found.cleared = true;
    },
  });

  let runs = 0;
  const gen = scheduler.currentGeneration();

  // Repeated schedule calls (e.g. burst of focus/online events) create AT MOST ONE timer
  assert.equal(scheduler.schedule(2500, () => { runs += 1; }, gen), true);
  assert.equal(scheduler.schedule(2500, () => { runs += 1; }, gen), false);
  assert.equal(scheduler.schedule(2500, () => { runs += 1; }, gen), false);
  assert.equal(timers.length, 1);
  assert.equal(scheduler.hasScheduledRetry(), true);

  // Unmount -> dispose cancels timer synchronously
  scheduler.dispose();
  assert.equal(timers[0].cleared, true);
  assert.equal(scheduler.hasScheduledRetry(), false);
  assert.equal(scheduler.isActive(gen), false);

  // Even if the platform fires the old callback or a late async continuation calls schedule(), 0 runs occur
  timers[0].fn();
  assert.equal(scheduler.schedule(2500, () => { runs += 1; }, gen), false);
  assert.equal(runs, 0, 'Disposed scheduler must never execute callbacks after unmount');
});

test('D2 & D3: Cross-tab originator lease defers sibling claims while Abort is enabled and protects pre-registration handles from early 404 deletion', () => {
  const map = new Map<string, string>();
  const storage: StorageLike = {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };

  const t0 = 1_700_000_000_000;
  const opId = 'op_cross_tab_lease_guard_01';
  const op = upsertPendingOperation(storage, {
    operationId: opId,
    quotaToken: 'tok_lease_01',
    assetTitle: 'Originator Deck',
    intent: 'pending_audit',
    createdAt: new Date(t0).toISOString(),
    updatedAt: new Date(t0).toISOString(),
    ownerTabId: 'tab_originator',
    ownerLeaseExpiresAt: t0 + OWNER_LEASE_TTL_MS,
    ownerClosed: false,
  });
  assert.ok(op);

  // While originator lease is live, sibling tab MUST defer and MUST NOT drop handle on early 404
  const siblingLive = evaluatePendingOpReconcileAction(op, 'tab_sibling', t0 + 1_000);
  assert.equal(siblingLive.action, 'defer_to_owner');
  assert.equal(
    shouldDropPendingOpOn404(op, 'tab_sibling', t0 + 1_000),
    false,
    'Sibling tab must never drop active originator pre-registration handle on 404'
  );

  // Even originator itself within pre-registration grace window must NOT drop on early 404
  assert.equal(
    shouldDropPendingOpOn404(op, 'tab_originator', t0 + PRE_REGISTRATION_404_GRACE_MS - 500),
    false
  );
  assert.equal(
    shouldDropPendingOpOn404(op, 'tab_originator', t0 + PRE_REGISTRATION_404_GRACE_MS + 100),
    true
  );

  // Once originator explicitly closes (pagehide/beforeunload), sibling takes over cleanly
  const closedOp = markPendingOperationOwnerClosed(storage, opId, 'tab_originator', t0 + 2_000);
  assert.ok(closedOp);
  assert.equal(closedOp.ownerClosed, true);
  assert.equal(closedOp.ownerLeaseExpiresAt, 0);

  const afterClose = evaluatePendingOpReconcileAction(closedOp, 'tab_sibling', t0 + 2_100);
  assert.equal(afterClose.action, 'claim_after_takeover');

  // Within closed-owner post-flight grace window, early 404 still does NOT delete the handle
  assert.equal(
    shouldDropPendingOpOn404(closedOp, 'tab_sibling', t0 + 2_000 + CLOSED_OWNER_POST_FLIGHT_GRACE_MS - 100),
    false
  );
  // After post-flight grace expires, 404 becomes terminal
  assert.equal(
    shouldDropPendingOpOn404(closedOp, 'tab_sibling', t0 + 2_000 + CLOSED_OWNER_POST_FLIGHT_GRACE_MS + 100),
    true
  );

  // D2: Lease expiry alone without explicit close or confirmed release of a bound Web Lock MUST defer (never auto-charge!)
  const expiredUnboundOp = { ...op, ownerClosed: false, ownerLockBound: false };
  assert.equal(
    evaluatePendingOpReconcileAction(expiredUnboundOp, 'tab_sibling', t0 + OWNER_LEASE_TTL_MS + 50, {
      ownerLockState: 'free',
      hasWebLocksSupport: true,
    }).action,
    'defer_to_owner'
  );
  // Confirmed release of a previously acquired owner Web Lock transfers authority cleanly
  const expiredBoundOp = { ...op, ownerClosed: false, ownerLockBound: true };
  assert.equal(
    evaluatePendingOpReconcileAction(expiredBoundOp, 'tab_sibling', t0 + OWNER_LEASE_TTL_MS + 50, {
      ownerLockState: 'free',
      hasWebLocksSupport: true,
    }).action,
    'claim_after_takeover'
  );

  // Cancel and claim intents are always runnable by any tab immediately
  assert.equal(
    evaluatePendingOpReconcileAction({ ...op, intent: 'cancel' }, 'tab_sibling', t0 + 100).action,
    'cancel'
  );
  assert.equal(
    evaluatePendingOpReconcileAction({ ...op, intent: 'claim' }, 'tab_sibling', t0 + 100).action,
    'claim'
  );
});

test('D4: mergeAndSaveAuditToVault atomically reads latest IndexedDB proof edits and merges inside one readwrite transaction', async () => {
  __resetVaultMemoryForTests();
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const metaStoreMap = new Map<string, unknown>();
  const assetStoreMap = new Map<string, { key: string; auditId: string; slideIndex: number; imageDataUrl: string }>();
  let readwriteTxCount = 0;

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction(storeNames: string | string[], mode: string) {
      if (mode === 'readwrite') readwriteTxCount += 1;
      const tx: Record<string, unknown> = {
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
        error: null as unknown,
      };
      const stagedMeta: Array<[string, unknown]> = [];
      const stagedAssets: Array<[string, { key: string; auditId: string; slideIndex: number; imageDataUrl: string }]> = [];
      let pendingReqs = 0;
      let finishScheduled = false;

      const scheduleCompleteIfIdle = () => {
        if (pendingReqs > 0 || finishScheduled) return;
        finishScheduled = true;
        queueMicrotask(() => {
          if (pendingReqs > 0) {
            finishScheduled = false;
            return;
          }
          for (const [k, v] of stagedMeta) metaStoreMap.set(k, v);
          for (const [k, v] of stagedAssets) assetStoreMap.set(k, v);
          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
        });
      };

      const makeReq = (resultValue: unknown) => {
        pendingReqs += 1;
        const req: Record<string, unknown> = {
          result: resultValue,
          onsuccess: null as null | (() => void),
          onerror: null as null | (() => void),
        };
        queueMicrotask(() => {
          pendingReqs -= 1;
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
          scheduleCompleteIfIdle();
        });
        return req;
      };

      tx.objectStore = (storeName: string) => {
        if (storeName === 'audit_meta') {
          return {
            put(val: { id: string }) {
              stagedMeta.push([val.id, structuredClone(val)]);
              scheduleCompleteIfIdle();
              return {};
            },
            get(id: string) {
              return makeReq(structuredClone(metaStoreMap.get(id)));
            },
            getAll() {
              return makeReq(Array.from(metaStoreMap.values()).map((v) => structuredClone(v)));
            },
            delete(id: string) {
              metaStoreMap.delete(id);
              return {};
            },
          };
        }
        return {
          put(val: { key: string; auditId: string; slideIndex: number; imageDataUrl: string }) {
            stagedAssets.push([val.key, structuredClone(val)]);
            scheduleCompleteIfIdle();
            return {};
          },
          index() {
            return {
              getAll(id: string) {
                return makeReq(
                  Array.from(assetStoreMap.values())
                    .filter((a) => a.auditId === id)
                    .map((v) => structuredClone(v))
                );
              },
              openKeyCursor() {
                return makeReq(null);
              },
            };
          },
        };
      };

      return tx;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const req: Record<string, unknown> = {
          result: fakeDb,
          onsuccess: null as null | (() => void),
          onerror: null as null | (() => void),
          onblocked: null as null | (() => void),
          onupgradeneeded: null as null | (() => void),
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    },
  });

  try {
    const serverReport = buildFlowSyncDemoReport({ skipImages: true });
    serverReport.id = 'audit_d4_cross_tab_merge';
    serverReport.createdAt = '2026-12-04T10:00:00.000Z';
    serverReport.updatedAt = '2026-12-04T10:00:00.000Z';
    serverReport.slides = serverReport.slides.map((s) => ({ ...s, imageDataUrl: VALID_1X1_PNG_DATA_URL }));
    serverReport.objections[0].proofAssetCompleted = false;

    // Tab A writes initial report AND then checks off proof item 0 in IndexedDB
    const tabAEdited = structuredClone(serverReport);
    tabAEdited.objections[0].proofAssetCompleted = true;
    tabAEdited.updatedAt = '2026-12-04T10:05:00.000Z';
    const seedStatus = await saveAuditToVault(tabAEdited);
    assert.equal(seedStatus.mode, 'indexeddb');

    // Simulate Tab B (stale memory) running focus recovery with the older server report (proofAssetCompleted=false)
    const txBefore = readwriteTxCount;
    const { status, report: merged } = await mergeAndSaveAuditToVault(
      serverReport,
      (incoming, latestDurable) => mergeRecoveredReportWithLocal(incoming, latestDurable)
    );
    assert.equal(status.mode, 'indexeddb');
    assert.equal(readwriteTxCount - txBefore, 1, 'Merge + write must execute inside a single readwrite transaction');
    assert.equal(
      merged.objections[0].proofAssetCompleted,
      true,
      'Merged report returned to Tab B must preserve Tab A durable proof checkoff'
    );

    // Reload from IndexedDB and verify durable state never regressed
    const reloaded = await loadFullAuditFromVault(serverReport.id);
    assert.equal(reloaded?.objections[0].proofAssetCompleted, true);
    assert.equal(reloaded?.slides[0].imageDataUrl, VALID_1X1_PNG_DATA_URL);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', originalDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
    __resetVaultMemoryForTests();
  }
});

test('D8: Full localStorage (QuotaExceededError) during legacy v2/v1 -> v3 migration preserves legacy keys and pending cancel intent without data loss', () => {
  const map = new Map<string, string>();
  let blockNewV3Writes = true;

  const storage: StorageLike = {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      if (blockNewV3Writes && k.startsWith(PENDING_OP_KEY_PREFIX)) {
        const err = new Error('QuotaExceededError: storage full');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };

  // Seed legacy v2 key (object map keyed by operationId) with a pending cancel and legacy v1 key with a pending claim
  map.set(
    PENDING_OPS_STORAGE_KEY,
    JSON.stringify({
      op_legacy_v2_cancel_01: {
        operationId: 'op_legacy_v2_cancel_01',
        quotaToken: 'tok_v2',
        assetTitle: 'Cancelled Legacy Deck',
        intent: 'cancel',
        createdAt: '2026-12-04T09:00:00.000Z',
        updatedAt: '2026-12-04T09:01:00.000Z',
      },
    })
  );
  map.set(
    LEGACY_PENDING_OP_STORAGE_KEY,
    JSON.stringify({
      operationId: 'op_legacy_v1_claim_01',
      quotaToken: 'tok_v1',
      assetTitle: 'Legacy V1 Deck',
      intent: 'claim',
      createdAt: '2026-12-04T08:00:00.000Z',
      updatedAt: '2026-12-04T08:01:00.000Z',
    })
  );

  // Trigger read while storage is full: legacy keys MUST NOT be deleted and both entries MUST remain visible!
  const opsWhileFull = readPendingOperations(storage);
  assert.equal(opsWhileFull.length, 2, 'Both legacy ops must remain visible when v3 writes fail');
  assert.ok(map.has(PENDING_OPS_STORAGE_KEY), 'Legacy v2 key must NOT be deleted when v3 write failed');
  assert.ok(map.has(LEGACY_PENDING_OP_STORAGE_KEY), 'Legacy v1 key must NOT be deleted when v3 write failed');

  const cancelOp = readPendingOperation(storage, 'op_legacy_v2_cancel_01');
  assert.equal(cancelOp?.intent, 'cancel', 'Pending cancel must survive full-storage migration attempt');

  // Once storage space becomes available, next read migrates and cleans up legacy keys
  blockNewV3Writes = false;
  const opsAfterFree = readPendingOperations(storage);
  assert.equal(opsAfterFree.length, 2);
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), false, 'Legacy v2 key should be removed once verified in v3');
  assert.equal(map.has(LEGACY_PENDING_OP_STORAGE_KEY), false, 'Legacy v1 key should be removed once verified in v3');
  assert.equal(readPendingOperation(storage, 'op_legacy_v2_cancel_01')?.intent, 'cancel');
  assert.equal(readPendingOperation(storage, 'op_legacy_v1_claim_01')?.intent, 'claim');

  // Removing an op cleans up cleanly
  removePendingOperation(storage, 'op_legacy_v2_cancel_01');
  assert.equal(readPendingOperation(storage, 'op_legacy_v2_cancel_01'), null);
});

test('D1: HTTP 200 with empty/malformed report ({} or stub) on claim/cancel/initial fails closed and stays retryable without burning a second credit', () => {
  const validReport = buildFlowSyncDemoReport({ skipImages: true });
  assert.equal(isUsableAuditReportPayload({}), false);
  assert.equal(isUsableAuditReportPayload({ id: 'only-id' }), false);
  assert.equal(isUsableAuditReportPayload({ id: 'x', assetTitle: 'Title', slides: [] }), false);
  assert.equal(isUsableAuditReportPayload(validReport), true);

  // Claim with HTTP 200 {"report": {}} MUST return retry_later (invalid_report_payload), NEVER recovered
  const claimEmpty = classifyClaimHttpOutcome({
    status: 200,
    parseOk: true,
    data: { report: {} },
  });
  assert.equal(claimEmpty.action, 'retry_later');
  assert.equal(claimEmpty.reason, 'invalid_report_payload');

  const claimStub = classifyClaimHttpOutcome({
    status: 200,
    parseOk: true,
    data: { report: { id: 'stub-only' } },
  });
  assert.equal(claimStub.action, 'retry_later');
  assert.equal(claimStub.reason, 'invalid_report_payload');

  const claimValid = classifyClaimHttpOutcome({
    status: 200,
    parseOk: true,
    data: { report: validReport },
  });
  assert.equal(claimValid.action, 'recovered');

  // Cancel with alreadyCommitted: true and report: {} MUST stay unconfirmed (never lie about abort or crash)
  assert.equal(
    classifyCancelHttpOutcome({
      status: 200,
      parseOk: true,
      data: { aborted: false, alreadyCommitted: true, report: {} },
    }).action,
    'unconfirmed'
  );

  // Initial audit with HTTP 200 {"report": {}} MUST stay reconcile_pending (retryable on same operationId)
  assert.equal(
    classifyInitialAuditHttpOutcome({
      status: 200,
      parseOk: true,
      data: { report: {} },
    }).action,
    'reconcile_pending'
  );
});

test('D2 & D3: Browser Web Lock (ownerLockHeld) blocks sibling claim and early 404 deletion even past 60s stall, and hands off cleanly once released', () => {
  const createdMs = Date.parse('2026-12-04T18:00:00.000Z');
  const stalled60sMs = createdMs + Math.max(OWNER_LEASE_TTL_MS, PRE_REGISTRATION_404_GRACE_MS) + 60_000;

  const stalledOp = {
    operationId: 'op_web_lock_owner_01',
    quotaToken: 'tok_lock_01',
    assetTitle: 'Paused Origin Deck',
    intent: 'pending_audit' as const,
    ownerTabId: 'tab_origin_paused',
    ownerHeartbeatAt: new Date(createdMs).toISOString(),
    ownerLockBound: true,
    createdAt: new Date(createdMs).toISOString(),
    updatedAt: new Date(createdMs).toISOString(),
  };

  // D2: Even 60s past OWNER_LEASE_TTL_MS, while originator Web Lock is held, sibling MUST defer (0 claims!)
  assert.equal(
    evaluatePendingOpReconcileAction(stalledOp, 'tab_sibling_b', stalled60sMs, {
      ownerLockHeld: true,
      hasWebLocksSupport: true,
    }).action,
    'defer_to_owner'
  );

  // D3: Even 60s past PRE_REGISTRATION_404_GRACE_MS, while originator Web Lock is held, sibling MUST NOT delete handle on 404!
  assert.equal(
    shouldDropPendingOpOn404(stalledOp, 'tab_sibling_b', stalled60sMs, {
      ownerLockHeld: true,
      hasWebLocksSupport: true,
    }),
    false
  );

  // Once originator closes/crashes and browser releases Web Lock, sibling takes over immediately
  assert.equal(
    evaluatePendingOpReconcileAction(stalledOp, 'tab_sibling_b', createdMs + 500, {
      ownerLockHeld: false,
      hasWebLocksSupport: true,
    }).action,
    'claim_after_takeover'
  );

  // Post-close 404 grace window is at least 5 seconds so in-flight /api/audit registration can land
  assert.ok(CLOSED_OWNER_POST_FLIGHT_GRACE_MS >= 5_000);
  const closedOp = {
    ...stalledOp,
    ownerClosed: true,
    updatedAt: new Date(createdMs + 1_000).toISOString(),
  };
  assert.equal(
    shouldDropPendingOpOn404(closedOp, 'tab_sibling_b', createdMs + 4_500, {
      ownerLockHeld: false,
      hasWebLocksSupport: true,
    }),
    false
  );
  assert.equal(
    shouldDropPendingOpOn404(closedOp, 'tab_sibling_b', createdMs + 1_000 + CLOSED_OWNER_POST_FLIGHT_GRACE_MS + 100, {
      ownerLockHeld: false,
      hasWebLocksSupport: true,
    }),
    true
  );
});

test('D8: Transient storage.getItem throw on legacy v2 and v1 keys never deletes legacy keys and recovers once readable', () => {
  const map = new Map<string, string>();
  let failLegacyReads = true;

  const storage: StorageLike = {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      if (failLegacyReads && (k === PENDING_OPS_STORAGE_KEY || k === LEGACY_PENDING_OP_STORAGE_KEY)) {
        throw new Error('SecurityError: transient storage read failure');
      }
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };

  map.set(
    PENDING_OPS_STORAGE_KEY,
    JSON.stringify({
      op_transient_v2_cancel: {
        operationId: 'op_transient_v2_cancel',
        quotaToken: 'tok_v2_trans',
        assetTitle: 'Transient V2 Cancel',
        intent: 'cancel',
        createdAt: '2026-12-04T12:00:00.000Z',
        updatedAt: '2026-12-04T12:01:00.000Z',
      },
    })
  );
  map.set(
    LEGACY_PENDING_OP_STORAGE_KEY,
    JSON.stringify({
      operationId: 'op_transient_v1_claim',
      quotaToken: 'tok_v1_trans',
      assetTitle: 'Transient V1 Claim',
      intent: 'claim',
      createdAt: '2026-12-04T11:00:00.000Z',
      updatedAt: '2026-12-04T11:01:00.000Z',
    })
  );

  // Read + remove calls during transient getItem failure MUST leave BOTH legacy keys untouched!
  const duringFailure = readPendingOperations(storage);
  assert.equal(duringFailure.length, 0);
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), true, 'Legacy v2 key must NOT be deleted on getItem readError');
  assert.equal(map.has(LEGACY_PENDING_OP_STORAGE_KEY), true, 'Legacy v1 key must NOT be deleted on getItem readError');

  removePendingOperation(storage, 'op_unrelated_123');
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), true, 'removePendingOperation must NOT delete unreadable legacy v2 key');
  assert.equal(map.has(LEGACY_PENDING_OP_STORAGE_KEY), true, 'removePendingOperation must NOT delete unreadable legacy v1 key');

  // Once storage reads succeed again, both legacy ops recover and migrate cleanly
  failLegacyReads = false;
  const recovered = readPendingOperations(storage);
  assert.equal(recovered.length, 2);
  assert.equal(readPendingOperation(storage, 'op_transient_v2_cancel')?.intent, 'cancel');
  assert.equal(readPendingOperation(storage, 'op_transient_v1_claim')?.intent, 'claim');
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), false);
  assert.equal(map.has(LEGACY_PENDING_OP_STORAGE_KEY), false);
});

test('Defects 1 & 2: Tri-state probeOperationOwnerLock maps thrown/rejected/missing Web Locks to unknown, deferring sibling claims and preserving pre-registration handles on inconclusive 404s', async () => {
  const originalNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    // 1. Throwing/rejecting navigator.locks.request MUST return 'unknown' (and isOperationOwnerLockHeld fails closed as true)
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          request() {
            return Promise.reject(new Error('LockManager unavailable'));
          },
        },
      },
    });
    assert.equal(await probeOperationOwnerLock('op_probe_err_01'), 'unknown');
    assert.equal(await isOperationOwnerLockHeld('op_probe_err_01'), true);

    // 2. Missing navigator.locks MUST return 'unknown'
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    assert.equal(await probeOperationOwnerLock('op_probe_missing_01'), 'unknown');

    // 3. Confirmed held lock (callback receives null) -> 'held'; granted shared lock -> 'free'
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          async request(_name: string, _opts: unknown, cb: (lock: unknown) => unknown) {
            return cb(null);
          },
        },
      },
    });
    assert.equal(await probeOperationOwnerLock('op_probe_held_01'), 'held');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          async request(_name: string, _opts: unknown, cb: (lock: unknown) => unknown) {
            return cb({ name: _name, mode: 'shared' });
          },
        },
      },
    });
    assert.equal(await probeOperationOwnerLock('op_probe_free_01'), 'free');
  } finally {
    if (originalNavDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavDesc);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }

  // 4. With ownerLockState: 'unknown', sibling MUST defer (NEVER claim) AND MUST NOT drop handle on 404
  //    even 12s+ past OWNER_LEASE_TTL_MS and PRE_REGISTRATION_404_GRACE_MS!
  const createdMs = Date.parse('2026-12-05T10:00:00.000Z');
  const twelveSecondsLater = createdMs + 12_500;
  const foreignOp = {
    operationId: 'op_unknown_probe_12s',
    quotaToken: 'tok_unknown_01',
    assetTitle: 'Origin Active Deck',
    intent: 'pending_audit' as const,
    ownerTabId: 'tab_origin_alive',
    ownerLeaseExpiresAt: createdMs + OWNER_LEASE_TTL_MS,
    ownerClosed: false,
    ownerLockBound: true,
    createdAt: new Date(createdMs).toISOString(),
    updatedAt: new Date(createdMs).toISOString(),
  };

  assert.equal(
    evaluatePendingOpReconcileAction(foreignOp, 'tab_sibling_probe_err', twelveSecondsLater, {
      ownerLockState: 'unknown',
      hasWebLocksSupport: true,
    }).action,
    'defer_to_owner'
  );
  assert.equal(
    shouldDropPendingOpOn404(foreignOp, 'tab_sibling_probe_err', twelveSecondsLater, {
      ownerLockState: 'unknown',
      hasWebLocksSupport: true,
    }),
    false,
    'Inconclusive 404 with unknown lock probe must never delete pre-registration handle'
  );

  // Affirmative handoff ('free' or ownerClosed: true) permits takeover cleanly
  assert.equal(
    evaluatePendingOpReconcileAction(foreignOp, 'tab_sibling_probe_err', twelveSecondsLater, {
      ownerLockState: 'free',
      hasWebLocksSupport: true,
    }).action,
    'claim_after_takeover'
  );
  assert.equal(
    evaluatePendingOpReconcileAction(
      { ...foreignOp, ownerClosed: true },
      'tab_sibling_probe_err',
      twelveSecondsLater,
      { ownerLockState: 'unknown', hasWebLocksSupport: true }
    ).action,
    'claim_after_takeover'
  );
});

test('Defect 3: Deep report validation rejects hollow outer shells (empty slide, empty personas, zero pins/rewrites/objections) across claim/cancel/initial recovery', () => {
  const hollowShell = {
    id: 'rep_hollow_shell_01',
    assetTitle: 'Paid shell',
    slides: [{}],
    personas: { cfo: {}, visitor: {}, copywriter: {} },
    pins: [],
    rewrites: [],
    objections: [],
  };
  const titleOnly = { id: 'paid-record', assetTitle: 'Title only' };

  assert.equal(isUsableAuditReportPayload(hollowShell), false);
  assert.equal(isUsableAuditReportPayload(titleOnly), false);

  const claimHollow = classifyClaimHttpOutcome({
    status: 200,
    parseOk: true,
    data: { report: hollowShell },
  });
  assert.equal(claimHollow.action, 'retry_later');
  assert.equal(claimHollow.reason, 'invalid_report_payload');

  const cancelHollow = classifyCancelHttpOutcome({
    status: 200,
    parseOk: true,
    data: { aborted: false, alreadyCommitted: true, report: hollowShell },
  });
  assert.equal(cancelHollow.action, 'unconfirmed');
  assert.equal(cancelHollow.reason, 'committed_without_report');

  const initialHollow = classifyInitialAuditHttpOutcome({
    status: 200,
    parseOk: true,
    data: { report: hollowShell },
  });
  assert.equal(initialHollow.action, 'reconcile_pending');
});

test('Defect 5: Transient v3 destination read fault during legacy migration preserves stronger v3 cancel and retains legacy v2 key until healthy merge', () => {
  const map = new Map<string, string>();
  const opId = 'op_v3_dest_read_fault_01';
  const v3Key = getPendingOpStorageKey(opId);
  let failV3DestRead = true;

  const storage: StorageLike = {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      if (failV3DestRead && k === v3Key) {
        throw new Error('SecurityError: transient v3 destination read fault');
      }
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };

  // Existing v3 key holds stronger 'cancel' while older legacy v2 key holds 'claim'
  map.set(
    v3Key,
    JSON.stringify({
      operationId: opId,
      quotaToken: 'tok_cancel',
      assetTitle: 'Cancelled Deck',
      intent: 'cancel',
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:02:00.000Z',
    })
  );
  map.set(
    PENDING_OPS_STORAGE_KEY,
    JSON.stringify({
      [opId]: {
        operationId: opId,
        quotaToken: 'tok_cancel',
        assetTitle: 'Cancelled Deck',
        intent: 'claim',
        createdAt: '2026-12-05T10:00:00.000Z',
        updatedAt: '2026-12-05T10:01:00.000Z',
      },
    })
  );

  // Trigger migration while v3 destination read throws:
  // MUST NOT overwrite v3 'cancel' with 'claim', and MUST retain legacy v2 key!
  readPendingOperations(storage);
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), true, 'Legacy v2 key must be retained on v3 destination read fault');
  const rawV3DuringFault = JSON.parse(map.get(v3Key) ?? '{}') as { intent?: string };
  assert.equal(rawV3DuringFault.intent, 'cancel', 'Existing v3 cancel must NEVER be downgraded to claim on read fault');

  // Once destination read recovers, migration completes cleanly with 'cancel' preserved
  failV3DestRead = false;
  const opsAfterRecovery = readPendingOperations(storage);
  assert.equal(opsAfterRecovery.length, 1);
  assert.equal(opsAfterRecovery[0].intent, 'cancel');
  assert.equal(map.has(PENDING_OPS_STORAGE_KEY), false, 'Legacy v2 key should clean up once safely merged');
});

test('A gateway error or another operation’s response retains the original claim', () => {
  const validReport = buildFlowSyncDemoReport({ skipImages: true });

  // Misleading proxy/gateway JSON 404 without typed terminal + matching operationId MUST stay retry_later
  const gateway404 = classifyClaimHttpOutcome({
    expectedOperationId: 'op_paid_original_01',
    status: 404,
    parseOk: true,
    data: { error: 'Route not found at gateway' },
  });
  assert.equal(gateway404.action, 'retry_later');
  assert.equal(gateway404.reason, 'transient_error');

  // Typed 404 or 409 aborted belonging to a DIFFERENT operationId MUST NOT drop this operation
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 404,
      parseOk: true,
      data: { operationId: 'op_other_operation_99', terminal: 'not_found', error: 'Not found' },
    }).action,
    'retry_later'
  );
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 409,
      parseOk: true,
      data: { operationId: 'op_other_operation_99', terminal: 'aborted', aborted: true },
    }).action,
    'retry_later'
  );

  // HTTP 200 carrying another operation's report MUST NOT falsely complete this operation
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 200,
      parseOk: true,
      data: { operationId: 'op_other_operation_99', report: validReport },
    }).action,
    'retry_later'
  );

  // Matching operationId with valid report recovers cleanly
  assert.equal(
    classifyClaimHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 200,
      parseOk: true,
      data: { operationId: 'op_paid_original_01', report: validReport },
    }).action,
    'recovered'
  );

  // Cancel endpoint also refuses gateway 404 or mismatched operationId
  assert.equal(
    classifyCancelHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 404,
      parseOk: true,
      data: { error: 'Not found' },
    }).action,
    'unconfirmed'
  );
  assert.equal(
    classifyCancelHttpOutcome({
      expectedOperationId: 'op_paid_original_01',
      status: 200,
      parseOk: true,
      data: { operationId: 'op_other_operation_99', aborted: true, alreadyCommitted: false },
    }).action,
    'unconfirmed'
  );
});

test('A free lock after failed acquisition cannot authorize an unconfirmed owner handoff', () => {
  const t0 = Date.parse('2026-12-09T00:00:00.000Z');
  const pastLease = t0 + OWNER_LEASE_TTL_MS + 15_000;

  // Originator failed to acquire Web Lock (ownerLockBound: false) and was paused past lease TTL
  const unboundOp = {
    operationId: 'op_unbound_owner_pause_01',
    quotaToken: 'tok_unbound_01',
    assetTitle: 'Paused Unbound Owner Deck',
    intent: 'pending_audit' as const,
    ownerTabId: 'tab_origin_unbound',
    ownerLeaseExpiresAt: t0 + OWNER_LEASE_TTL_MS,
    ownerClosed: false,
    ownerLockBound: false,
    createdAt: new Date(t0).toISOString(),
    updatedAt: new Date(t0).toISOString(),
  };

  // Sibling sees free lock + expired heartbeat, but MUST defer (0 claims!) because lock was never bound
  assert.equal(
    evaluatePendingOpReconcileAction(unboundOp, 'tab_sibling_02', pastLease, {
      ownerLockState: 'free',
      hasWebLocksSupport: true,
    }).action,
    'defer_to_owner'
  );
  assert.equal(
    shouldDropPendingOpOn404(unboundOp, 'tab_sibling_02', pastLease, {
      ownerLockState: 'free',
      hasWebLocksSupport: true,
    }),
    false
  );

  // Explicit owner closure (pagehide/beforeunload) DOES authorize handoff cleanly
  assert.equal(
    evaluatePendingOpReconcileAction(
      { ...unboundOp, ownerClosed: true },
      'tab_sibling_02',
      pastLease,
      { ownerLockState: 'free', hasWebLocksSupport: true }
    ).action,
    'claim_after_takeover'
  );

  // Confirmed release of a bound lock ALSO authorizes handoff cleanly
  assert.equal(
    evaluatePendingOpReconcileAction(
      { ...unboundOp, ownerLockBound: true },
      'tab_sibling_02',
      pastLease,
      { ownerLockState: 'free', hasWebLocksSupport: true }
    ).action,
    'claim_after_takeover'
  );
});






