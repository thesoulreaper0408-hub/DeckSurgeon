/**
 * Single canonical, version-aware deep validator for DECKSURGEON `AuditReport` payloads.
 *
 * Shared across disk persistence & migration (`quotaStore.ts`), claim/cancel/initial HTTP
 * classification (`operationRecovery.ts`), and foreground/background recovery (`App.tsx`)
 * so server and client ALWAYS agree on whether a report payload is complete and usable.
 *
 * Zero external dependencies and native Node/Vite/TSX compatible.
 */

import type {
  AnalysisDepth,
  AssetSlide,
  AssetType,
  AuditReport,
  PersonaId,
  PinSeverity,
  PrimaryGoal,
  RewriteSlotType,
  VerdictBand,
} from '../types/audit';
import {
  sanitizeApiAuditResponse,
  validateRewriteAngles,
} from './forensicLogic.ts';

const VALID_ASSET_TYPES = new Set<AssetType>(['pitch_deck', 'landing_page', 'raw_copy']);
const VALID_PRIMARY_GOALS = new Set<PrimaryGoal>([
  'raise_capital',
  'book_demos',
  'direct_checkout',
  'lead_capture',
]);
const VALID_ANALYSIS_DEPTHS = new Set<AnalysisDepth>(['standard', 'deep_forensic']);
const VALID_VERDICT_BANDS = new Set<VerdictBand>([
  'CRITICAL HEMORRHAGE',
  'SEVERE FRICTION',
  'SUB-OPTIMAL',
  'SURGICAL READY',
  'CATEGORY KILLER',
]);
const VALID_PERSONAS = new Set<PersonaId>(['cfo', 'visitor', 'copywriter']);
const VALID_SEVERITIES = new Set<PinSeverity>(['bleed', 'clot', 'clean']);
const VALID_REWRITE_SLOTS = new Set<RewriteSlotType>([
  'headline',
  'subheadline',
  'value_bullets',
  'cta',
  'custom',
]);
const RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isFiniteNumberInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
}

function isNonNegFiniteInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0;
}

function validateSlide(slide: unknown): string | null {
  if (!isPlainRecord(slide)) return 'slide must be an object';
  if (!isNonNegFiniteInt(slide.index)) return 'slide.index must be a non-negative integer';
  if (!isNonEmptyString(slide.label)) return 'slide.label must be a non-empty string';

  const hasText = isNonEmptyString(slide.extractedText);
  const hasImage =
    typeof slide.imageDataUrl === 'string' && RASTER_DATA_URL_RE.test(slide.imageDataUrl.trim());
  if (!hasText && !hasImage) {
    return 'slide must have non-empty extractedText or a valid raster imageDataUrl';
  }
  return null;
}

function validatePersona(persona: unknown, expectedId: PersonaId): string | null {
  if (!isPlainRecord(persona)) return `personas.${expectedId} must be an object`;
  if (persona.id !== undefined && persona.id !== expectedId) {
    return `personas.${expectedId}.id mismatch`;
  }
  if (persona.incomplete === true) {
    return `personas.${expectedId} is marked incomplete`;
  }
  if (!isFiniteNumberInRange(persona.score, 0, 100)) {
    return `personas.${expectedId}.score must be a finite number in 0..100`;
  }
  if (!isNonEmptyString(persona.headlineVerdict)) {
    return `personas.${expectedId}.headlineVerdict must be non-empty`;
  }
  if (!isNonEmptyString(persona.biggestDealbreaker)) {
    return `personas.${expectedId}.biggestDealbreaker must be non-empty`;
  }
  if (!isNonEmptyString(persona.topWin)) {
    return `personas.${expectedId}.topWin must be non-empty`;
  }
  if (!Array.isArray(persona.deductions)) {
    return `personas.${expectedId}.deductions must be an array`;
  }
  for (let i = 0; i < persona.deductions.length; i++) {
    const d = persona.deductions[i];
    if (!isPlainRecord(d)) return `personas.${expectedId}.deductions[${i}] must be an object`;
    if (!isNonEmptyString(d.rule)) return `personas.${expectedId}.deductions[${i}].rule must be non-empty`;
    if (!isFiniteNumberInRange(d.pointsDeducted, 0, 100)) {
      return `personas.${expectedId}.deductions[${i}].pointsDeducted must be a finite number in 0..100`;
    }
  }
  return null;
}

function validatePin(pin: unknown, slideCount: number): string | null {
  if (!isPlainRecord(pin)) return 'pin must be an object';
  if (!isNonEmptyString(pin.id)) return 'pin.id must be non-empty';
  if (!isNonNegFiniteInt(pin.slideIndex) || pin.slideIndex >= slideCount) {
    return 'pin.slideIndex out of bounds';
  }
  if (!isFiniteNumberInRange(pin.x, 0, 100) || !isFiniteNumberInRange(pin.y, 0, 100)) {
    return 'pin coordinates must be finite numbers in 0..100';
  }
  if (!VALID_PERSONAS.has(pin.persona as PersonaId)) return 'pin.persona invalid';
  if (!VALID_SEVERITIES.has(pin.severity as PinSeverity)) return 'pin.severity invalid';
  if (!isNonEmptyString(pin.title)) return 'pin.title must be non-empty';
  if (!isNonEmptyString(pin.diagnosis)) return 'pin.diagnosis must be non-empty';
  if (!isNonEmptyString(pin.surgicalFix)) return 'pin.surgicalFix must be non-empty';
  return null;
}

function validateRewrite(block: unknown, slideCount: number): string | null {
  if (!isPlainRecord(block)) return 'rewrite block must be an object';
  if (!isNonEmptyString(block.id)) return 'rewrite.id must be non-empty';
  if (!VALID_REWRITE_SLOTS.has(block.slotType as RewriteSlotType)) {
    return 'rewrite.slotType is missing or invalid';
  }
  if (!isNonEmptyString(block.blockLabel)) return 'rewrite.blockLabel must be non-empty';
  if (!isNonEmptyString(block.originalCopy)) return 'rewrite.originalCopy must be non-empty';
  if (!isNonEmptyString(block.whyItBleeds)) return 'rewrite.whyItBleeds must be non-empty';
  if (
    block.slideIndex !== undefined &&
    block.slideIndex !== null &&
    (!isNonNegFiniteInt(block.slideIndex) || block.slideIndex >= slideCount)
  ) {
    return 'rewrite.slideIndex out of bounds';
  }
  try {
    validateRewriteAngles(block.angles, block.originalCopy);
  } catch (err) {
    return err instanceof Error ? err.message : 'rewrite.angles failed strict validation';
  }
  return null;
}

function validateObjection(obj: unknown): string | null {
  if (!isPlainRecord(obj)) return 'objection must be an object';
  if (!isNonEmptyString(obj.id)) return 'objection.id must be non-empty';
  if (!isFiniteNumberInRange(obj.killProbabilityPct, 0, 100)) {
    return 'objection.killProbabilityPct must be a finite number in 0..100';
  }
  if (!VALID_PERSONAS.has(obj.persona as PersonaId)) return 'objection.persona invalid';
  if (!isNonEmptyString(obj.objectionTitle)) return 'objection.objectionTitle must be non-empty';
  if (!isNonEmptyString(obj.faqAnswerBlock)) return 'objection.faqAnswerBlock must be non-empty';
  return null;
}

function validateBlinkVerdict(blink: unknown): string | null {
  if (!isPlainRecord(blink)) return 'blinkTestVerdict must be an object';
  if (typeof blink.passed !== 'boolean') return 'blinkTestVerdict.passed must be a boolean';
  if (!isNonEmptyString(blink.whatIsItGuess)) return 'blinkTestVerdict.whatIsItGuess must be non-empty';
  if (!isNonEmptyString(blink.whoIsItForGuess)) return 'blinkTestVerdict.whoIsItForGuess must be non-empty';
  if (!isNonEmptyString(blink.whyCareGuess)) return 'blinkTestVerdict.whyCareGuess must be non-empty';
  if (!isNonEmptyString(blink.coldVisitorVerdict)) {
    return 'blinkTestVerdict.coldVisitorVerdict must be non-empty';
  }
  if (!Array.isArray(blink.topConfusionPinIds)) {
    return 'blinkTestVerdict.topConfusionPinIds must be an array';
  }
  return null;
}

export interface ReportValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Version-aware deep validator for persisted/recovered `AuditReport` payloads.
 * Accepts current `schemaVersion: '1.0.0'` reports as well as historical unversioned
 * complete reports (missing `schemaVersion`), while rejecting unsupported future versions,
 * shallow identity stubs (`{ id, assetTitle }`), and empty outer shells (`slides: [{}]`,
 * `personas: { cfo: {}, visitor: {}, copywriter: {} }`, `pins: []`, etc.).
 */
export function validateCompleteAuditReport(val: unknown): ReportValidationResult {
  if (!isPlainRecord(val)) {
    return { valid: false, reason: 'report must be a plain object' };
  }
  if (val.schemaVersion !== undefined && val.schemaVersion !== '1.0.0') {
    return { valid: false, reason: `unsupported schemaVersion: ${String(val.schemaVersion)}` };
  }
  if (!isNonEmptyString(val.id)) {
    return { valid: false, reason: 'report.id must be a non-empty string' };
  }
  if (!isNonEmptyString(val.assetTitle)) {
    return { valid: false, reason: 'report.assetTitle must be a non-empty string' };
  }
  if (!VALID_ASSET_TYPES.has(val.assetType as AssetType)) {
    return { valid: false, reason: 'report.assetType is missing or invalid' };
  }
  if (!isNonEmptyString(val.targetIcp)) {
    return { valid: false, reason: 'report.targetIcp must be a non-empty string' };
  }
  if (!VALID_PRIMARY_GOALS.has(val.primaryGoal as PrimaryGoal)) {
    return { valid: false, reason: 'report.primaryGoal is missing or invalid' };
  }
  if (!VALID_ANALYSIS_DEPTHS.has(val.analysisDepth as AnalysisDepth)) {
    return { valid: false, reason: 'report.analysisDepth is missing or invalid' };
  }
  if (!isFiniteNumberInRange(val.compositeScore, 0, 100)) {
    return { valid: false, reason: 'report.compositeScore must be a finite number in 0..100' };
  }
  if (!VALID_VERDICT_BANDS.has(val.verdictBand as VerdictBand)) {
    return { valid: false, reason: 'report.verdictBand is missing or invalid' };
  }
  if (!isNonEmptyString(val.executiveSummary)) {
    return { valid: false, reason: 'report.executiveSummary must be a non-empty string' };
  }

  const blinkErr = validateBlinkVerdict(val.blinkTestVerdict);
  if (blinkErr) return { valid: false, reason: blinkErr };

  if (!Array.isArray(val.slides) || val.slides.length === 0 || val.slides.length > 20) {
    return { valid: false, reason: 'report.slides must contain 1..20 valid slides' };
  }
  for (let i = 0; i < val.slides.length; i++) {
    const slideErr = validateSlide(val.slides[i]);
    if (slideErr) return { valid: false, reason: `slides[${i}]: ${slideErr}` };
  }

  if (!isPlainRecord(val.personas)) {
    return { valid: false, reason: 'report.personas must be an object' };
  }
  for (const pid of ['cfo', 'visitor', 'copywriter'] as const) {
    const pErr = validatePersona(val.personas[pid], pid);
    if (pErr) return { valid: false, reason: pErr };
  }

  if (!Array.isArray(val.pins) || val.pins.length === 0) {
    return { valid: false, reason: 'report.pins must be a non-empty array' };
  }
  for (let i = 0; i < val.pins.length; i++) {
    const pinErr = validatePin(val.pins[i], val.slides.length);
    if (pinErr) return { valid: false, reason: `pins[${i}]: ${pinErr}` };
  }

  if (!Array.isArray(val.rewrites) || val.rewrites.length < 4) {
    return { valid: false, reason: 'report.rewrites must contain at least 4 valid rewrite blocks' };
  }
  const seenRewriteIds = new Set<string>();
  for (let i = 0; i < val.rewrites.length; i++) {
    const rwErr = validateRewrite(val.rewrites[i], val.slides.length);
    if (rwErr) return { valid: false, reason: `rewrites[${i}]: ${rwErr}` };
    const rwId = String((val.rewrites[i] as Record<string, unknown>).id).trim();
    if (seenRewriteIds.has(rwId)) {
      return { valid: false, reason: `rewrites[${i}]: duplicate rewrite id "${rwId}"` };
    }
    seenRewriteIds.add(rwId);
  }

  if (!Array.isArray(val.objections) || val.objections.length !== 7) {
    return { valid: false, reason: 'report.objections must contain 7 valid objections' };
  }
  for (let i = 0; i < val.objections.length; i++) {
    const objErr = validateObjection(val.objections[i]);
    if (objErr) return { valid: false, reason: `objections[${i}]: ${objErr}` };
  }

  // Run the exact browser sanitization/post-processing checks so disk persistence and
  // billing NEVER accept a report that the UI cannot open.
  try {
    sanitizeApiAuditResponse(val, {
      id: val.id as string,
      parentAuditId: typeof val.parentAuditId === 'string' ? val.parentAuditId : null,
      assetTitle: val.assetTitle as string,
      assetType: val.assetType as AssetType,
      targetIcp: val.targetIcp as string,
      primaryGoal: val.primaryGoal as PrimaryGoal,
      analysisDepth: val.analysisDepth as AnalysisDepth,
      slides: val.slides as AssetSlide[],
      isDemo: false,
      minPins: 1,
      enforceCoverage: false,
    });
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'report failed browser sanitization check',
    };
  }

  return { valid: true };
}

export function isUsableCompleteAuditReport(val: unknown): val is AuditReport {
  return validateCompleteAuditReport(val).valid;
}
