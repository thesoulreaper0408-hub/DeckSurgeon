import type {
  AnalysisDepth,
  AssetSlide,
  AssetType,
  AuditReport,
  BlinkGutAnswer,
  BlinkTestSession,
  BlinkTestVerdict,
  DeductionItem,
  DeductionRuleCode,
  ObjectionItem,
  PersonaAssessment,
  PersonaId,
  PinSeverity,
  PortableSnapshotEnvelope,
  PortableVaultBackupEnvelope,
  PrimaryGoal,
  RewriteAngle,
  RewriteAngleId,
  RewriteBlock,
  RewriteSlotType,
  SurgicalPin,
  VerdictBand,
} from '../types/audit';
import { validateRasterBinaryPayload } from './imageBounds.ts';

export const RASTER_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i;

export const MAX_RAW_COPY_CHARS = 25000;
export const MAX_RAW_SECTIONS = 12;
export const MAX_SNAPSHOT_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_VAULT_BACKUP_IMPORT_BYTES = 200 * 1024 * 1024;
export const MAX_VAULT_BACKUP_REPORTS = 500;
export const MAX_AUDIT_PAYLOAD_BYTES = 18 * 1024 * 1024;
const MAX_INLINE_THUMB_CHARS = 65_000;

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function computeCompositeScore(
  cfoScore: number,
  visitorScore: number,
  copywriterScore: number
): number {
  const c = clamp(Math.round(cfoScore), 0, 100);
  const v = clamp(Math.round(visitorScore), 0, 100);
  const p = clamp(Math.round(copywriterScore), 0, 100);
  return Math.round(c * 0.35 + v * 0.35 + p * 0.3);
}

export function getVerdictBand(compositeScore: number): VerdictBand {
  const s = clamp(Math.round(compositeScore), 0, 100);
  if (s <= 39) return 'CRITICAL HEMORRHAGE';
  if (s <= 59) return 'SEVERE FRICTION';
  if (s <= 74) return 'SUB-OPTIMAL';
  if (s <= 89) return 'SURGICAL READY';
  return 'CATEGORY KILLER';
}

export function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function sanitizePlainText(input: unknown, fallback = '', maxLen = 1000): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function sanitizeFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'decksurgeon-audit';
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ds-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function estimateBase64ByteLength(b64: string): number {
  const len = b64.length;
  if (len === 0 || len % 4 === 1) return -1;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.floor((len * 3) / 4) - padding;
}

function decodeBase64Prefix(b64: string, maxBytes = 262_144): Uint8Array | null {
  if (!b64 || b64.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const maxChars = Math.ceil(maxBytes / 3) * 4;
  const chunk = b64.length <= maxChars ? b64 : b64.slice(0, maxChars);
  if (chunk.length < 4) return null;
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(chunk, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    if (typeof atob === 'function') {
      const bin = atob(chunk);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verifies that a data URL is strictly a structurally valid, bounded raster PNG, JPEG, or WebP
 * containing real image dimensions and pixel payload (rejecting 8-byte signatures, header-only
 * stubs, SVG/HTML masquerades, and decompression bombs).
 */
export function isValidRasterDataUrl(dataUrl: string): boolean {
  const match = dataUrl.match(RASTER_DATA_URL_REGEX);
  if (!match) return false;
  const rawSubtype = match[1].toLowerCase();
  const expectedFormat: 'png' | 'jpeg' | 'webp' =
    rawSubtype === 'jpg' || rawSubtype === 'jpeg'
      ? 'jpeg'
      : rawSubtype === 'webp'
        ? 'webp'
        : 'png';
  const base64Body = match[2];
  const totalBytes = estimateBase64ByteLength(base64Body);
  if (totalBytes < 30) return false;
  // Decode full PNG payloads (up to 8 MiB) so CRC32, DEFLATE scanlines, and Adler-32 are validated synchronously
  const maxDecodeBytes = expectedFormat === 'png' ? 8 * 1024 * 1024 : 262_144;
  const bytes = decodeBase64Prefix(base64Body, maxDecodeBytes);
  if (!bytes || bytes.length < 24) return false;
  return validateRasterBinaryPayload(bytes, expectedFormat, totalBytes) !== null;
}

function isStrictFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deterministic pin anti-clustering helper (pure utility; never called to mutate
 * canonical stored coordinates during AI validation or snapshot restoration).
 */
export function separateOverlappingPins(
  pins: SurgicalPin[],
  minDistance = 6.5
): SurgicalPin[] {
  const placedBySlide = new Map<number, Array<{ x: number; y: number }>>();

  return pins.map((pin) => {
    const existing = placedBySlide.get(pin.slideIndex) ?? [];
    let x = clamp(Number(pin.x) || 50, 4, 96);
    let y = clamp(Number(pin.y) || 50, 4, 96);

    const hasCollision = (cx: number, cy: number) =>
      existing.some((pt) => Math.hypot(cx - pt.x, cy - pt.y) < minDistance);

    if (hasCollision(x, y)) {
      let resolved = false;
      for (let ring = 1; ring <= 8 && !resolved; ring++) {
        const radius = ring * 3.8;
        for (let step = 0; step < 12; step++) {
          const angle = (step * Math.PI * 2) / 12;
          const candidateX = clamp(Math.round((x + Math.cos(angle) * radius) * 10) / 10, 4, 96);
          const candidateY = clamp(Math.round((y + Math.sin(angle) * radius) * 10) / 10, 4, 96);
          if (!hasCollision(candidateX, candidateY)) {
            x = candidateX;
            y = candidateY;
            resolved = true;
            break;
          }
        }
      }
    }

    existing.push({ x, y });
    placedBySlide.set(pin.slideIndex, existing);
    return {
      ...pin,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
    };
  });
}

export interface DisplayPinPosition {
  pin: SurgicalPin;
  displayX: number;
  displayY: number;
  wasNudged: boolean;
}

export interface DisplayPinLayoutOptions {
  /** Minimum percentage fallback when rendered pixel bounds are unavailable. */
  minDistancePct?: number;
  /** Rendered slide image width in CSS pixels. */
  imageWidthPx?: number;
  /** Rendered slide image height in CSS pixels. */
  imageHeightPx?: number;
  /** Base pin marker diameter in CSS pixels (e.g., 30 on mobile, 26 on desktop). */
  pinDiameterPx?: number;
  /** Selected pin scale multiplier (e.g., 1.22). */
  selectedScale?: number;
  /** Extra center-to-center clearance gap in CSS pixels. */
  gapPx?: number;
}

/**
 * Deterministic render-time anti-clustering pass for pins on a single slide.
 * When rendered image CSS pixel dimensions are provided, checks collisions in
 * rendered CSS pixels using actual marker radii (including selected scaling) so
 * adjacent pins never overlap centers on narrow mobile viewports or zoom levels.
 * Preserves canonical stored coordinates without mutation.
 */
export function resolveDisplayPinPositions(
  pins: SurgicalPin[],
  minDistanceOrOptions: number | DisplayPinLayoutOptions = 4.5
): DisplayPinPosition[] {
  const opts: DisplayPinLayoutOptions =
    typeof minDistanceOrOptions === 'number'
      ? { minDistancePct: minDistanceOrOptions }
      : minDistanceOrOptions;

  const minDistancePct = opts.minDistancePct ?? 4.5;
  const imgW =
    typeof opts.imageWidthPx === 'number' &&
    Number.isFinite(opts.imageWidthPx) &&
    opts.imageWidthPx > 20
      ? opts.imageWidthPx
      : null;
  const imgH =
    typeof opts.imageHeightPx === 'number' &&
    Number.isFinite(opts.imageHeightPx) &&
    opts.imageHeightPx > 20
      ? opts.imageHeightPx
      : null;

  if (imgW !== null && imgH !== null) {
    const baseDiameterPx = opts.pinDiameterPx ?? 26;
    const selectedScale = opts.selectedScale ?? 1.22;
    const gapPx = opts.gapPx ?? 4;
    const baseRadiusPx = baseDiameterPx / 2;
    const selectedRadiusPx = baseRadiusPx * selectedScale;
    // Required center-to-center clearance so even when one pin is selected (scaled 1.22x),
    // neither pin overlaps the other's hit target or covers its center.
    const minCenterDistPx = selectedRadiusPx + baseRadiusPx + gapPx;

    const minPctX = clamp(((baseRadiusPx + 2) / imgW) * 100, 4, 20);
    const maxPctX = 100 - minPctX;
    const minPctY = clamp(((baseRadiusPx + 2) / imgH) * 100, 4, 24);
    const maxPctY = 100 - minPctY;

    const placedPx: Array<{ px: number; py: number }> = [];

    const collidesPx = (px: number, py: number) =>
      placedPx.some((pt) => Math.hypot(px - pt.px, py - pt.py) < minCenterDistPx);

    const minClearancePx = (px: number, py: number) => {
      if (placedPx.length === 0) return Number.POSITIVE_INFINITY;
      let best = Number.POSITIVE_INFINITY;
      for (const pt of placedPx) {
        const d = Math.hypot(px - pt.px, py - pt.py);
        if (d < best) best = d;
      }
      return best;
    };

    return pins.map((pin) => {
      const origX = clamp(Number(pin.x) || 50, 4, 96);
      const origY = clamp(Number(pin.y) || 50, 4, 96);
      const origPxX = (origX / 100) * imgW;
      const origPxY = (origY / 100) * imgH;

      let displayX = origX;
      let displayY = origY;
      let chosenPxX = origPxX;
      let chosenPxY = origPxY;
      let wasNudged = false;

      if (collidesPx(origPxX, origPxY)) {
        let resolved = false;
        const ringStepPx = Math.max(8, minCenterDistPx * 0.45);
        for (let ring = 1; ring <= 16 && !resolved; ring++) {
          const radiusPx = ring * ringStepPx;
          const steps = 24;
          let bestCandidate: { cx: number; cy: number; px: number; py: number; distToOrig: number } | null = null;
          for (let step = 0; step < steps; step++) {
            const angle = (step * Math.PI * 2) / steps;
            const rawPxX = origPxX + Math.cos(angle) * radiusPx;
            const rawPxY = origPxY + Math.sin(angle) * radiusPx;
            const cx = clamp(Math.round((rawPxX / imgW) * 1000) / 10, minPctX, maxPctX);
            const cy = clamp(Math.round((rawPxY / imgH) * 1000) / 10, minPctY, maxPctY);
            const px = (cx / 100) * imgW;
            const py = (cy / 100) * imgH;
            if (!collidesPx(px, py)) {
              const distToOrig = Math.hypot(px - origPxX, py - origPxY);
              if (!bestCandidate || distToOrig < bestCandidate.distToOrig) {
                bestCandidate = { cx, cy, px, py, distToOrig };
              }
            }
          }
          if (bestCandidate) {
            displayX = bestCandidate.cx;
            displayY = bestCandidate.cy;
            chosenPxX = bestCandidate.px;
            chosenPxY = bestCandidate.py;
            wasNudged = Math.hypot(displayX - origX, displayY - origY) > 0.05;
            resolved = true;
          }
        }

        // Fallback grid search maximizing minimum clearance on tightly packed small viewports
        if (!resolved) {
          let bestClearance = -1;
          let bestFallback = { cx: origX, cy: origY, px: origPxX, py: origPxY };
          for (let gx = 0; gx <= 12; gx++) {
            for (let gy = 0; gy <= 8; gy++) {
              const cx = minPctX + ((maxPctX - minPctX) * gx) / 12;
              const cy = minPctY + ((maxPctY - minPctY) * gy) / 8;
              const px = (cx / 100) * imgW;
              const py = (cy / 100) * imgH;
              const clearance = minClearancePx(px, py);
              if (clearance > bestClearance) {
                bestClearance = clearance;
                bestFallback = {
                  cx: Math.round(cx * 10) / 10,
                  cy: Math.round(cy * 10) / 10,
                  px,
                  py,
                };
              }
            }
          }
          displayX = bestFallback.cx;
          displayY = bestFallback.cy;
          chosenPxX = bestFallback.px;
          chosenPxY = bestFallback.py;
          wasNudged = Math.hypot(displayX - origX, displayY - origY) > 0.05;
        }
      }

      placedPx.push({ px: chosenPxX, py: chosenPxY });
      return {
        pin,
        displayX: Math.round(displayX * 10) / 10,
        displayY: Math.round(displayY * 10) / 10,
        wasNudged,
      };
    });
  }

  // Fallback percentage-space layout when rendered pixel bounds are unavailable (e.g., print or pure unit tests)
  const placed: Array<{ x: number; y: number }> = [];

  return pins.map((pin) => {
    const origX = clamp(Number(pin.x) || 50, 4, 96);
    const origY = clamp(Number(pin.y) || 50, 4, 96);
    let displayX = origX;
    let displayY = origY;
    let wasNudged = false;

    const collides = (cx: number, cy: number) =>
      placed.some((pt) => Math.hypot(cx - pt.x, cy - pt.y) < minDistancePct);

    if (collides(displayX, displayY)) {
      let resolved = false;
      for (let ring = 1; ring <= 6 && !resolved; ring++) {
        const radius = ring * (minDistancePct * 0.72);
        for (let step = 0; step < 12; step++) {
          const angle = (step * Math.PI * 2) / 12;
          const cx = clamp(Math.round((origX + Math.cos(angle) * radius) * 10) / 10, 4, 96);
          const cy = clamp(Math.round((origY + Math.sin(angle) * radius) * 10) / 10, 4, 96);
          if (!collides(cx, cy)) {
            displayX = cx;
            displayY = cy;
            wasNudged = true;
            resolved = true;
            break;
          }
        }
      }
    }

    placed.push({ x: displayX, y: displayY });
    return {
      pin,
      displayX: Math.round(displayX * 10) / 10,
      displayY: Math.round(displayY * 10) / 10,
      wasNudged,
    };
  });
}

export interface TooltipPlacement {
  vertical: 'above' | 'below';
  horizontal: 'left' | 'center' | 'right';
}

/**
 * Smart Edge-Flipping Tooltip placement rules:
 * - Right edge (x > 75): flip tooltip left ('left' = right-aligned to pin)
 * - Left edge (x < 25): flip tooltip right ('right' = left-aligned to pin)
 * - Top edge (y < 20): flip tooltip below
 * - Bottom edge (y > 75): flip tooltip above
 * - Safe default: above + centered
 */
export function getTooltipPlacement(x: number, y: number): TooltipPlacement {
  const vertical: 'above' | 'below' = y < 20 ? 'below' : 'above';
  const horizontal: 'left' | 'center' | 'right' =
    x > 75 ? 'left' : x < 25 ? 'right' : 'center';
  return { vertical, horizontal };
}

const VALID_PERSONAS = new Set<PersonaId>(['cfo', 'visitor', 'copywriter']);
const VALID_SEVERITIES = new Set<PinSeverity>(['bleed', 'clot', 'clean']);
const VALID_SLOTS = new Set<RewriteSlotType>([
  'headline',
  'subheadline',
  'value_bullets',
  'cta',
  'custom',
]);
const VALID_ANGLE_ID_SET = new Set<RewriteAngleId>([
  'direct_response_proof',
  'pain_mechanism',
  'contrarian_wedge',
]);
const VALID_DEDUCTION_CODES = new Set<DeductionRuleCode>([
  'FAKE_TAM',
  'ZERO_PROOF_OR_ROI',
  'FAILED_5SEC_BLINK',
  'VAGUE_HERO_HEADLINE',
  'DEAD_CTA',
  'OTHER',
]);
const VALID_GUT_ANSWERS = new Set<BlinkGutAnswer>(['yes', 'no', 'unsure']);
const SAFE_STABLE_ID_REGEX = /^[A-Za-z0-9_-]{2,48}$/;

function normalizeCopyFingerprint(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Evaluates explicit rubric hard caps per persona using exact deduction rule identifiers
 * first, with tightly anchored fallback patterns ONLY when legacy deductions omit `code`.
 * Unrelated deductions (e.g., headline font size or CTA contrast ratio) never trigger caps.
 */
export function evaluatePersonaHardCap(
  id: PersonaId,
  deductions: DeductionItem[],
  blinkPassed: boolean | null
): { cap: number | null; reason: string | null } {
  if (id === 'cfo') {
    const hasFakeTam = deductions.some((d) =>
      d.code
        ? d.code === 'FAKE_TAM'
        : /\b(top[-\s]?down\s+(fake\s+)?tam|fake\s+(?:\$?[\d.]+[bmtk]?\s+)?tam|1%\s+of\s+.*market|gartner\s+tam|ungrounded\s+tam)\b/i.test(
            d.rule
          )
    );
    const hasZeroProof = deductions.some((d) =>
      d.code
        ? d.code === 'ZERO_PROOF_OR_ROI'
        : /\b(zero\s+(quantitative\s+)?proof|no\s+(quantitative\s+)?proof|missing\s+unit\s+economics|zero\s+roi|missing\s+(buyer\s+)?roi)\b/i.test(
            d.rule
          )
    );
    if (hasFakeTam) {
      return { cap: 48, reason: 'Hard cap (<=48): Top-down / ungrounded TAM math.' };
    }
    if (hasZeroProof) {
      return { cap: 48, reason: 'Hard cap (<=48): Zero quantitative proof or unit economics.' };
    }
  }

  if (id === 'visitor') {
    const failedBlinkRule = deductions.some((d) =>
      d.code
        ? d.code === 'FAILED_5SEC_BLINK'
        : /\b(fails?\s+5[-\s]?sec|failed\s+5[-\s]?sec|5[-\s]?second\s+(blink|clarity)\s+fail)\b/i.test(
            d.rule
          )
    );
    if (blinkPassed === false || failedBlinkRule) {
      return { cap: 46, reason: 'Hard cap (<=46): Failed 5-Second Blink Test clarity.' };
    }
  }

  if (id === 'copywriter') {
    const hasVagueHeadline = deductions.some((d) =>
      d.code
        ? d.code === 'VAGUE_HERO_HEADLINE'
        : /\b(vague|generic|buzzword|ego[-\s]?centric|unclear|meaningless)\b.*\b(headline|h1|cover\s+title)\b|\b(headline|h1|cover\s+title)\b.*\b(vague|generic|buzzword|ego[-\s]?centric|unclear|hides\s+what)\b/i.test(
            d.rule
          )
    );
    const hasDeadCta = deductions.some((d) =>
      d.code
        ? d.code === 'DEAD_CTA'
        : /\b(dead|weak|vague|generic|high[-\s]?friction)\b.*\b(cta|call[-\s]?to[-\s]?action)\b|\b(learn\s+more|request\s+info|submit\s+inquiry)\b.*\b(cta|button)\b|\b(cta|call[-\s]?to[-\s]?action)\b.*\b(learn\s+more|submit|request\s+info)\b/i.test(
            d.rule
          )
    );
    if (hasVagueHeadline && hasDeadCta) {
      return {
        cap: 48,
        reason: 'Hard cap (<=48): Vague hero headline combined with dead/friction-heavy CTA.',
      };
    }
  }

  return { cap: null, reason: null };
}

function parseStrictPersona(
  id: PersonaId,
  raw: unknown,
  blinkPassed: boolean | null
): PersonaAssessment {
  if (!isPlainObject(raw)) {
    throw new Error(`Provider omitted required "${id}" persona assessment.`);
  }

  if (!isStrictFiniteNumber(raw.score) || raw.score < 0 || raw.score > 100) {
    throw new Error(
      `Persona "${id}" is missing a valid finite numeric score in 0..100.`
    );
  }

  const headlineVerdict = sanitizePlainText(raw.headlineVerdict, '', 180);
  const biggestDealbreaker = sanitizePlainText(raw.biggestDealbreaker, '', 220);
  const topWin = sanitizePlainText(raw.topWin, '', 220);

  if (!headlineVerdict || !biggestDealbreaker || !topWin) {
    throw new Error(
      `Persona "${id}" is missing required headlineVerdict, biggestDealbreaker, or topWin.`
    );
  }

  if (!Array.isArray(raw.deductions)) {
    throw new Error(`Persona "${id}" is missing a valid deductions array.`);
  }

  const deductions: DeductionItem[] = [];
  for (let idx = 0; idx < raw.deductions.length; idx++) {
    const d = raw.deductions[idx];
    if (!isPlainObject(d)) {
      throw new Error(
        `Persona "${id}" deduction #${idx + 1} is malformed (expected an object with rule and pointsDeducted).`
      );
    }
    const rule = sanitizePlainText(d.rule, '', 160);
    if (!rule) {
      throw new Error(`Persona "${id}" deduction #${idx + 1} is missing a valid rule description.`);
    }
    if (
      typeof d.pointsDeducted !== 'number' ||
      !Number.isFinite(d.pointsDeducted) ||
      d.pointsDeducted <= 0 ||
      d.pointsDeducted > 35
    ) {
      throw new Error(
        `Persona "${id}" deduction #${idx + 1} ("${rule}") has invalid pointsDeducted (expected finite number between 1 and 35).`
      );
    }
    let code: DeductionRuleCode | undefined;
    if (d.code !== undefined && d.code !== null && d.code !== '') {
      if (typeof d.code !== 'string') {
        throw new Error(`Persona "${id}" deduction #${idx + 1} has a non-string rule code.`);
      }
      const normalizedCode = d.code.trim().toUpperCase();
      if (!VALID_DEDUCTION_CODES.has(normalizedCode as DeductionRuleCode)) {
        throw new Error(
          `Persona "${id}" deduction #${idx + 1} has unrecognized deduction code "${normalizedCode}".`
        );
      }
      code = normalizedCode as DeductionRuleCode;
    }
    deductions.push({
      ...(code ? { code } : {}),
      rule,
      pointsDeducted: clamp(Math.round(d.pointsDeducted), 1, 35),
    });
  }

  const sumDeductions = deductions.reduce((acc, d) => acc + d.pointsDeducted, 0);
  const { cap, reason } = evaluatePersonaHardCap(id, deductions, blinkPassed);

  // Fail closed if provider reported a score inconsistent with zero deductions
  // (e.g., uncapped score 98 or 1 with deductions: [] must fail rather than inflate to 100)
  if (deductions.length === 0) {
    const expectedEmptyScore = cap ?? 100;
    if (Math.round(raw.score) !== expectedEmptyScore) {
      throw new Error(
        `Persona "${id}" reported score ${raw.score} with zero deductions (expected ${expectedEmptyScore}); deduction evidence is required.`
      );
    }
  }

  // Exact ledger formula: score = max(0, min(applicableCap ?? 100, 100 - sum(validatedDeductions)))
  const rawFromLedger = clamp(100 - sumDeductions, 0, 100);
  const score = Math.max(0, Math.min(cap ?? 100, rawFromLedger));

  return {
    id,
    score,
    headlineVerdict,
    biggestDealbreaker,
    topWin,
    deductions,
    ...(cap !== null ? { hardCapApplied: cap, hardCapReason: reason } : {}),
  };
}

/**
 * Strictly validates EXACTLY 3 independently identifiable rewrite mechanisms from live AI
 * or reroll responses. Rejects extra/missing angles, invalid or duplicate angleId mechanisms,
 * duplicate copy, unmodified originalCopy, or recycled copy from previousAngles.
 */
export function validateRewriteAngles(
  rawAngles: unknown,
  originalCopy: string,
  options?: {
    allowUnchangedOriginal?: boolean;
    previousAngles?: Array<{ rewrittenCopy: string }>;
  }
): [RewriteAngle, RewriteAngle, RewriteAngle] {
  if (!Array.isArray(rawAngles) || rawAngles.length !== 3) {
    throw new Error('Expected exactly 3 distinct rewrite angles.');
  }

  const origFp = normalizeCopyFingerprint(originalCopy);
  const prevFps = new Set<string>(
    (options?.previousAngles ?? [])
      .map((a) => normalizeCopyFingerprint(a.rewrittenCopy))
      .filter(Boolean)
  );
  const seenCopy = new Set<string>();
  const seenAngleIds = new Set<RewriteAngleId>();
  const seenRanks = new Set<number>();
  const validated: RewriteAngle[] = [];

  for (let idx = 0; idx < 3; idx++) {
    const raw = rawAngles[idx];
    if (!isPlainObject(raw)) {
      throw new Error(`Rewrite angle #${idx + 1} is missing or malformed.`);
    }

    const rawAngleId = typeof raw.angleId === 'string' ? raw.angleId.trim() : '';
    if (!VALID_ANGLE_ID_SET.has(rawAngleId as RewriteAngleId)) {
      throw new Error(
        `Rewrite angle #${idx + 1} has missing or invalid angleId "${rawAngleId || '(empty)'}".`
      );
    }
    const angleId = rawAngleId as RewriteAngleId;
    if (seenAngleIds.has(angleId)) {
      throw new Error(`Rewrite angles contain duplicate mechanism "${angleId}".`);
    }
    seenAngleIds.add(angleId);

    const rawRank = raw.rank;
    let rank: 1 | 2 | 3;
    if (rawRank === undefined || rawRank === null) {
      rank = (idx + 1) as 1 | 2 | 3;
    } else if (rawRank === 1 || rawRank === 2 || rawRank === 3) {
      rank = rawRank;
    } else {
      throw new Error(`Rewrite angle #${idx + 1} has invalid rank (expected 1, 2, or 3).`);
    }
    if (seenRanks.has(rank)) {
      throw new Error(`Rewrite angles contain duplicate rank ${rank}.`);
    }
    seenRanks.add(rank);

    const angleLabel = sanitizePlainText(raw.angleLabel, '', 48);
    const rewrittenCopy = sanitizePlainText(raw.rewrittenCopy, '', 750);
    const rationale = sanitizePlainText(raw.rationale, '', 240);

    if (!angleLabel || !rewrittenCopy || !rationale) {
      throw new Error(
        `Rewrite angle #${idx + 1} is missing angleLabel, rewrittenCopy, or rationale.`
      );
    }

    const fp = normalizeCopyFingerprint(rewrittenCopy);
    if (!options?.allowUnchangedOriginal && origFp && fp === origFp) {
      throw new Error(
        `Rewrite angle #${idx + 1} repeated the original bleeding copy unchanged.`
      );
    }
    if (prevFps.has(fp)) {
      throw new Error(
        `Rewrite angle #${idx + 1} recycled copy from the previous angle set.`
      );
    }
    if (seenCopy.has(fp)) {
      throw new Error(`Rewrite angle #${idx + 1} duplicated another angle's copy.`);
    }
    seenCopy.add(fp);

    validated.push({
      rank,
      angleId,
      angleLabel,
      rewrittenCopy,
      rationale,
    });
  }

  if (seenAngleIds.size !== 3) {
    throw new Error(
      'Rewrite angles must cover all 3 mechanisms (direct_response_proof, pain_mechanism, contrarian_wedge).'
    );
  }

  validated.sort((a, b) => a.rank - b.rank);
  return validated as [RewriteAngle, RewriteAngle, RewriteAngle];
}

export interface RawAuditContext {
  id?: string;
  parentAuditId?: string | null;
  assetTitle: string;
  assetType: AssetType;
  targetIcp: string;
  primaryGoal: PrimaryGoal;
  analysisDepth: AnalysisDepth;
  slides: AssetSlide[];
  isDemo?: boolean;
  /** Minimum valid pins required (overrides depth default when set). */
  minPins?: number;
  /** Enforce Standard (8-14) / Deep (14-24) pin counts, persona coverage, and slide coverage (true for live AI responses). */
  enforceCoverage?: boolean;
}

/**
 * Strict Live Provider Post-Processor & Validator:
 * Validates every required persona, pin, rewrite block, objection, and Blink verdict
 * from the AI provider without synthesizing fake scores, pins, copy, lifts, or confusion links.
 * Preserves canonical pin coordinates (x, y) and builds an unambiguous raw->canonical ID map.
 */
export function postProcessAuditOutput(
  rawJson: unknown,
  ctx: RawAuditContext
): AuditReport {
  if (!isPlainObject(rawJson)) {
    throw new Error('AI returned an invalid non-object audit payload.');
  }
  const obj = rawJson;

  if (!isPlainObject(obj.personas)) {
    throw new Error('AI response is missing the required personas scorecard object.');
  }

  if (!isPlainObject(obj.blinkTestVerdict)) {
    throw new Error('AI response is missing blinkTestVerdict.');
  }
  const rawBlink = obj.blinkTestVerdict;
  if (typeof rawBlink.passed !== 'boolean') {
    throw new Error('AI response blinkTestVerdict.passed must be a boolean.');
  }
  const whatIsItGuess = sanitizePlainText(rawBlink.whatIsItGuess, '', 260);
  const whoIsItForGuess = sanitizePlainText(rawBlink.whoIsItForGuess, '', 260);
  const whyCareGuess = sanitizePlainText(rawBlink.whyCareGuess, '', 260);
  const coldVisitorVerdict = sanitizePlainText(rawBlink.coldVisitorVerdict, '', 340);
  if (!whatIsItGuess || !whoIsItForGuess || !whyCareGuess || !coldVisitorVerdict) {
    throw new Error('AI response blinkTestVerdict is missing required visitor guesses or verdict.');
  }

  const cfo = parseStrictPersona('cfo', obj.personas.cfo, rawBlink.passed);
  const visitor = parseStrictPersona('visitor', obj.personas.visitor, rawBlink.passed);
  const copywriter = parseStrictPersona('copywriter', obj.personas.copywriter, rawBlink.passed);

  const compositeScore = clamp(
    computeCompositeScore(cfo.score, visitor.score, copywriter.score),
    0,
    100
  );
  const verdictBand = getVerdictBand(compositeScore);

  const executiveSummary = sanitizePlainText(obj.executiveSummary, '', 480);
  if (!executiveSummary) {
    throw new Error('AI response is missing executiveSummary.');
  }

  const maxSlideIndex = Math.max(0, ctx.slides.length - 1);
  if (!Array.isArray(obj.pins)) {
    throw new Error('AI response is missing pins array.');
  }

  const maxAllowedPins =
    ctx.enforceCoverage && ctx.analysisDepth === 'standard' ? 14 : 24;

  const seenPinSignatures = new Map<string, string>();
  const rawPinIdToSig = new Map<string, string>();
  const rawToCanonicalPinId = new Map<string, string>();
  const pins: SurgicalPin[] = [];

  // Validate EVERY pin entry in the response (including entries beyond maxAllowedPins)
  // so duplicate raw pin IDs later in the array cannot slip past the display cap.
  for (let idx = 0; idx < obj.pins.length; idx++) {
    const p = obj.pins[idx];
    if (!isPlainObject(p)) continue;

    if (!VALID_PERSONAS.has(p.persona as PersonaId)) continue;
    if (!VALID_SEVERITIES.has(p.severity as PinSeverity)) continue;

    const persona = p.persona as PersonaId;
    const severity = p.severity as PinSeverity;

    // Require strict finite numeric JSON types BEFORE rounding/clamping (reject null, false, strings)
    if (!isStrictFiniteNumber(p.slideIndex)) {
      throw new Error(`Pin #${idx + 1} has invalid slideIndex (expected finite number).`);
    }
    if (!isStrictFiniteNumber(p.x)) {
      throw new Error(`Pin #${idx + 1} has invalid x coordinate (expected finite number).`);
    }
    if (!isStrictFiniteNumber(p.y)) {
      throw new Error(`Pin #${idx + 1} has invalid y coordinate (expected finite number).`);
    }

    const slideIndex = clamp(Math.round(p.slideIndex), 0, maxSlideIndex);
    const x = Math.round(clamp(p.x, 4, 96) * 10) / 10;
    const y = Math.round(clamp(p.y, 4, 96) * 10) / 10;

    const title = sanitizePlainText(p.title, '', 80);
    const quotedWeakText = sanitizePlainText(p.quotedWeakText, '', 220);
    const diagnosis = sanitizePlainText(p.diagnosis, '', 550);
    const surgicalFix = sanitizePlainText(p.surgicalFix, '', 650);
    const category = sanitizePlainText(p.category, '', 44);

    if (!title || !quotedWeakText || !diagnosis || !surgicalFix || !category) {
      continue;
    }

    if (severity !== 'clean' && (!isStrictFiniteNumber(p.estimatedLiftPct) || p.estimatedLiftPct <= 0)) {
      continue;
    }
    if (
      severity === 'clean' &&
      p.estimatedLiftPct !== undefined &&
      p.estimatedLiftPct !== null &&
      !isStrictFiniteNumber(p.estimatedLiftPct)
    ) {
      continue;
    }
    const estimatedLiftPct =
      severity === 'clean' ? 0 : clamp(Math.round(p.estimatedLiftPct as number), 1, 45);

    const rawPinId = typeof p.id === 'string' ? p.id.trim() : '';
    const sig = `${slideIndex}|${persona}|${title.toLowerCase()}|${quotedWeakText.toLowerCase()}`;

    // Check raw-ID ambiguity across the FULL array BEFORE deduplication or display capping
    if (rawPinId) {
      const priorSig = rawPinIdToSig.get(rawPinId);
      if (priorSig !== undefined && priorSig !== sig) {
        throw new Error(`Ambiguous duplicate raw pin ID "${rawPinId}" across distinct findings.`);
      }
      rawPinIdToSig.set(rawPinId, sig);
    }

    const existingCanonicalId = seenPinSignatures.get(sig);
    if (existingCanonicalId) {
      if (rawPinId && !rawToCanonicalPinId.has(rawPinId)) {
        rawToCanonicalPinId.set(rawPinId, existingCanonicalId);
      }
      continue;
    }

    if (pins.length >= maxAllowedPins) {
      continue;
    }

    const canonicalId = `PIN-${String(pins.length + 1).padStart(2, '0')}`;
    seenPinSignatures.set(sig, canonicalId);
    if (rawPinId) {
      rawToCanonicalPinId.set(rawPinId, canonicalId);
    }

    pins.push({
      id: canonicalId,
      slideIndex,
      x,
      y,
      persona,
      severity,
      category,
      title,
      quotedWeakText,
      diagnosis,
      surgicalFix,
      estimatedLiftPct,
    });
  }

  const defaultMinPins = ctx.enforceCoverage
    ? ctx.analysisDepth === 'deep_forensic'
      ? 14
      : 8
    : 1;
  const requiredMinPins = ctx.minPins ?? defaultMinPins;
  if (pins.length < requiredMinPins) {
    throw new Error(
      `AI returned only ${pins.length} valid forensic pin(s); at least ${requiredMinPins} required for ${ctx.analysisDepth} depth.`
    );
  }

  if (ctx.enforceCoverage) {
    const personaCounts: Record<PersonaId, number> = { cfo: 0, visitor: 0, copywriter: 0 };
    const coveredSlides = new Set<number>();
    for (const p of pins) {
      personaCounts[p.persona]++;
      coveredSlides.add(p.slideIndex);
    }

    const minPerPersona = ctx.analysisDepth === 'deep_forensic' ? 2 : 1;
    const missingPersonas = (['cfo', 'visitor', 'copywriter'] as PersonaId[]).filter(
      (id) => personaCounts[id] < minPerPersona
    );
    if (missingPersonas.length > 0) {
      throw new Error(
        `AI response lacked required persona pin coverage (${missingPersonas.join(', ')} needed at least ${minPerPersona} pin(s) each).`
      );
    }

    if (ctx.slides.length >= 2) {
      if (ctx.analysisDepth === 'deep_forensic') {
        const missingSlideNums: number[] = [];
        for (let sIdx = 0; sIdx < ctx.slides.length; sIdx++) {
          if (!coveredSlides.has(sIdx)) {
            missingSlideNums.push(sIdx + 1);
          }
        }
        if (missingSlideNums.length > 0) {
          throw new Error(
            `Deep Forensic mode requires every slide to be covered: AI pinned ${coveredSlides.size} of ${ctx.slides.length} slides (missing slide(s): ${missingSlideNums.join(', ')}).`
          );
        }
      } else {
        const minSlides = Math.min(ctx.slides.length, 2);
        if (coveredSlides.size < minSlides) {
          throw new Error(
            `AI pinned only ${coveredSlides.size} of ${ctx.slides.length} slide(s); at least ${minSlides} distinct slides must be covered for ${ctx.analysisDepth} depth.`
          );
        }
      }
    }
  }

  const pinById = new Map(pins.map((p) => [p.id, p]));
  const pinIdSet = new Set(pins.map((p) => p.id));

  // Resolve a pin reference strictly through rawToCanonicalPinId when raw IDs exist
  const resolvePinReference = (rawRef: string): string | null => {
    const trimmed = rawRef.trim();
    if (!trimmed) return null;
    if (rawToCanonicalPinId.size > 0) {
      const mapped = rawToCanonicalPinId.get(trimmed);
      return mapped && pinIdSet.has(mapped) ? mapped : null;
    }
    return pinIdSet.has(trimmed) ? trimmed : null;
  };

  // Strictly validate rewrites (minimum 4 valid blocks, max 6, each with 3 distinct valid mechanisms)
  if (!Array.isArray(obj.rewrites)) {
    throw new Error('AI response is missing rewrites array.');
  }

  const seenRewriteSignatures = new Set<string>();
  const usedRewriteIds = new Set<string>();
  const rewrites: RewriteBlock[] = [];

  for (let idx = 0; idx < obj.rewrites.length && rewrites.length < 6; idx++) {
    const r = obj.rewrites[idx];
    if (!isPlainObject(r)) continue;

    if (!VALID_SLOTS.has(r.slotType as RewriteSlotType)) continue;
    const slotType = r.slotType as RewriteSlotType;
    const blockLabel = sanitizePlainText(r.blockLabel, '', 64);
    const originalCopy = sanitizePlainText(r.originalCopy, '', 600);
    const whyItBleeds = sanitizePlainText(r.whyItBleeds, '', 300);

    if (!blockLabel || !originalCopy || !whyItBleeds) continue;

    const rwSig = `${slotType}|${blockLabel.toLowerCase()}|${originalCopy.toLowerCase()}`;
    if (seenRewriteSignatures.has(rwSig)) continue;

    let angles: [RewriteAngle, RewriteAngle, RewriteAngle];
    try {
      angles = validateRewriteAngles(r.angles, originalCopy);
    } catch {
      continue;
    }

    const rawBlockId = typeof r.id === 'string' ? r.id.trim() : '';
    let stableBlockId: string;
    if (rawBlockId && SAFE_STABLE_ID_REGEX.test(rawBlockId)) {
      if (usedRewriteIds.has(rawBlockId)) {
        throw new Error(`Ambiguous duplicate rewrite block ID "${rawBlockId}".`);
      }
      stableBlockId = rawBlockId;
    } else {
      let counter = rewrites.length + 1;
      stableBlockId = `RW-${String(counter).padStart(2, '0')}`;
      while (usedRewriteIds.has(stableBlockId)) {
        counter++;
        stableBlockId = `RW-${String(counter).padStart(2, '0')}`;
      }
    }
    usedRewriteIds.add(stableBlockId);
    seenRewriteSignatures.add(rwSig);

    const hasExplicitSlide = r.slideIndex !== undefined && r.slideIndex !== null;
    if (hasExplicitSlide && !isStrictFiniteNumber(r.slideIndex)) {
      throw new Error(`Rewrite #${idx + 1} has invalid slideIndex (expected finite number).`);
    }
    const explicitSlideIndex = hasExplicitSlide
      ? clamp(Math.round(r.slideIndex as number), 0, maxSlideIndex)
      : null;

    const linkedPinRaw = typeof r.linkedPinId === 'string' ? r.linkedPinId.trim() : '';
    const resolvedPinId = linkedPinRaw ? resolvePinReference(linkedPinRaw) : null;
    const resolvedPin = resolvedPinId ? pinById.get(resolvedPinId) : undefined;

    // Enforce slide-scope consistency: an explicit Slide N rewrite can NEVER point to a pin on Slide M != N
    const linkedPinId =
      resolvedPinId &&
      resolvedPin &&
      (explicitSlideIndex === null || resolvedPin.slideIndex === explicitSlideIndex)
        ? resolvedPinId
        : null;

    const slideIndex =
      explicitSlideIndex !== null
        ? explicitSlideIndex
        : linkedPinId
          ? pinById.get(linkedPinId)?.slideIndex ?? 0
          : 0;

    rewrites.push({
      id: stableBlockId,
      slotType,
      blockLabel,
      linkedPinId,
      slideIndex,
      originalCopy,
      whyItBleeds,
      selectedAngleRank: 1,
      customEditedCopy: { 1: null, 2: null, 3: null },
      angles,
    });
  }

  if (rewrites.length < 4) {
    throw new Error(
      `AI returned only ${rewrites.length} valid rewrite block(s); at least 4 complete 3-angle rewrite blocks are required.`
    );
  }

  // Strictly validate objections (exact 7 distinct objections with real fields & strict boolean flag)
  if (!Array.isArray(obj.objections)) {
    throw new Error('AI response is missing objections array.');
  }

  const seenObjectionTitles = new Set<string>();
  const normalizedObjections: Array<Omit<ObjectionItem, 'id' | 'rank'>> = [];

  for (let idx = 0; idx < obj.objections.length && normalizedObjections.length < 7; idx++) {
    const o = obj.objections[idx];
    if (!isPlainObject(o)) continue;

    if (!VALID_PERSONAS.has(o.persona as PersonaId)) continue;
    const persona = o.persona as PersonaId;

    const objectionTitle = sanitizePlainText(o.objectionTitle, '', 100);
    const prospectInnerMonologue = sanitizePlainText(o.prospectInnerMonologue, '', 340);
    const faqAnswerBlock = sanitizePlainText(o.faqAnswerBlock, '', 700);
    const missingProofAsset = sanitizePlainText(o.missingProofAsset, '', 300);
    const riskReversalGuarantee = sanitizePlainText(o.riskReversalGuarantee, '', 380);

    if (
      !objectionTitle ||
      !prospectInnerMonologue ||
      !faqAnswerBlock ||
      !missingProofAsset ||
      !riskReversalGuarantee
    ) {
      continue;
    }

    const titleKey = objectionTitle.toLowerCase();
    if (seenObjectionTitles.has(titleKey)) continue;

    const rawProb = o.killProbabilityPct;
    if (!isStrictFiniteNumber(rawProb) || rawProb < 0 || rawProb > 100) {
      throw new Error(
        `Objection "${objectionTitle}" has invalid killProbabilityPct (expected finite number 0-100).`
      );
    }

    if (o.proofAssetCompleted !== undefined && typeof o.proofAssetCompleted !== 'boolean') {
      throw new Error(
        `Objection "${objectionTitle}" has non-boolean proofAssetCompleted value.`
      );
    }

    seenObjectionTitles.add(titleKey);
    normalizedObjections.push({
      killProbabilityPct: clamp(Math.round(rawProb), 0, 100),
      persona,
      objectionTitle,
      prospectInnerMonologue,
      faqAnswerBlock,
      missingProofAsset,
      riskReversalGuarantee,
      proofAssetCompleted: o.proofAssetCompleted === true,
    });
  }

  if (normalizedObjections.length !== 7) {
    throw new Error(
      `AI returned ${normalizedObjections.length} valid unspoken objection(s); exactly 7 ranked objections are required.`
    );
  }

  normalizedObjections.sort((a, b) => b.killProbabilityPct - a.killProbabilityPct);
  const objections: ObjectionItem[] = normalizedObjections.map((item, idx) => ({
    ...item,
    id: `OBJ-${String(idx + 1).padStart(2, '0')}`,
    rank: idx + 1,
  }));

  // Remap topConfusionPinIds strictly through resolvePinReference AND restrict to Slide 1 (slideIndex === 0)
  const remappedConfusionIds: string[] = [];
  if (Array.isArray(rawBlink.topConfusionPinIds)) {
    for (const rawId of rawBlink.topConfusionPinIds) {
      if (typeof rawId !== 'string') continue;
      const mapped = resolvePinReference(rawId);
      const mappedPin = mapped ? pinById.get(mapped) : undefined;
      if (
        mapped &&
        mappedPin &&
        mappedPin.slideIndex === 0 &&
        !remappedConfusionIds.includes(mapped)
      ) {
        remappedConfusionIds.push(mapped);
      }
    }
  }
  const topConfusionPinIds = remappedConfusionIds.slice(0, 3);

  const blinkTestVerdict: BlinkTestVerdict = {
    passed: rawBlink.passed,
    whatIsItGuess,
    whoIsItForGuess,
    whyCareGuess,
    coldVisitorVerdict,
    topConfusionPinIds,
  };

  const now = new Date().toISOString();
  const slide0Img = ctx.slides[0]?.imageDataUrl ?? null;
  const boundedThumb =
    slide0Img && slide0Img.length <= MAX_INLINE_THUMB_CHARS ? slide0Img : null;

  return {
    id: ctx.id ?? generateUuid(),
    schemaVersion: '1.0.0',
    isDemo: ctx.isDemo === true,
    createdAt: now,
    updatedAt: now,
    parentAuditId: ctx.parentAuditId ?? null,
    assetTitle: sanitizePlainText(ctx.assetTitle, 'Untitled Forensic Audit', 120),
    assetType: ctx.assetType,
    targetIcp: sanitizePlainText(ctx.targetIcp, 'B2B Decision Maker', 200),
    primaryGoal: ctx.primaryGoal,
    analysisDepth: ctx.analysisDepth,
    slides: ctx.slides,
    thumbnailDataUrl: boundedThumb,
    assetsLoaded: true,
    compositeScore,
    verdictBand,
    executiveSummary,
    blinkTestVerdict,
    lastBlinkTestSession: null,
    personas: { cfo, visitor, copywriter },
    pins,
    rewrites,
    objections,
  };
}

/**
 * Client-side strict validator called right after receiving /api/audit response
 * and BEFORE persisting to IndexedDB Vault.
 */
export function sanitizeApiAuditResponse(
  rawReport: unknown,
  ctx: RawAuditContext
): AuditReport {
  if (!isPlainObject(rawReport)) {
    throw new Error('Server returned an empty or invalid audit report.');
  }
  const r = rawReport;
  const sanitized = postProcessAuditOutput(r, {
    ...ctx,
    id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : ctx.id ?? generateUuid(),
    isDemo: false,
  });
  if (typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt))) {
    sanitized.createdAt = r.createdAt;
  }
  if (typeof r.updatedAt === 'string' && !Number.isNaN(Date.parse(r.updatedAt))) {
    sanitized.updatedAt = r.updatedAt;
  }
  return sanitized;
}

/**
 * Decimal-safe sentence splitter: splits only at terminal punctuation followed by
 * whitespace or end-of-string, never splitting decimals like 1.2 or 2.4.
 */
function splitIntoSentencesPreservingTokens(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '.' || ch === '!' || ch === '?') {
      if (
        ch === '.' &&
        i > 0 &&
        i + 1 < text.length &&
        /\d/.test(text[i - 1]) &&
        /\d/.test(text[i + 1])
      ) {
        continue;
      }

      let end = i;
      while (end + 1 < text.length && /[.!?]/.test(text[end + 1])) {
        end++;
      }
      while (end + 1 < text.length && /["'”’)\]]/.test(text[end + 1])) {
        end++;
      }

      if (end + 1 === text.length || /\s/.test(text[end + 1])) {
        const seg = text.slice(start, end + 1).trim();
        if (seg) sentences.push(seg);
        i = end;
        start = end + 1;
      }
    }
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences.length > 0 ? sentences : [text.trim()];
}

/**
 * Raw Copy / Markdown auto-splitter:
 * Priority: (1) #/##/### headings (preserving preambles and heading-only sections)
 * -> (2) --- dividers -> (3) double blank lines ->
 * (4) wall-of-text decimal-safe sentence boundary chunking (~220-260 words).
 * Enforces 25,000 char cap and 12 section cap without silently dropping tokens.
 */
export function splitRawCopyIntoSections(rawText: string): {
  slides: AssetSlide[];
  truncatedChars: boolean;
  truncatedSections: boolean;
  totalWords: number;
} {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return {
      slides: [],
      truncatedChars: false,
      truncatedSections: false,
      totalWords: 0,
    };
  }

  const truncatedChars = normalized.length > MAX_RAW_COPY_CHARS;
  const bounded = truncatedChars
    ? normalized.slice(0, MAX_RAW_COPY_CHARS)
    : normalized;

  let chunks: Array<{ label: string; text: string }> = [];

  // 1. Markdown headings (#, ##, ###)
  const hasMarkdownHeadings = /(?:^|\n)#{1,3}\s+\S/.test(bounded);
  if (hasMarkdownHeadings) {
    const lines = bounded.split('\n');
    let hasSeenHeading = false;
    let currentLabel = 'Opening / Preamble';
    let currentHeadingText = '';
    let buffer: string[] = [];

    const flushCurrent = () => {
      const bodyText = buffer.join('\n').trim();
      if (!hasSeenHeading) {
        if (bodyText) {
          chunks.push({ label: currentLabel, text: bodyText });
        }
        return;
      }
      if (currentHeadingText && bodyText) {
        // Preserve the complete, untruncated heading alongside section body for both reader and AI
        chunks.push({ label: currentLabel, text: `${currentHeadingText}\n${bodyText}` });
      } else if (bodyText) {
        chunks.push({ label: currentLabel, text: bodyText });
      } else if (currentHeadingText) {
        chunks.push({ label: currentLabel, text: currentHeadingText });
      }
    };

    for (const line of lines) {
      const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
      if (headingMatch) {
        flushCurrent();
        hasSeenHeading = true;
        currentHeadingText = headingMatch[1].trim();
        currentLabel =
          currentHeadingText.length > 48
            ? `${currentHeadingText.slice(0, 47)}…`
            : currentHeadingText;
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
    flushCurrent();
  } else if (/(?:^|\n)\s*---+\s*(?:\n|$)/.test(bounded)) {
    // 2. Horizontal rules
    const parts = bounded
      .split(/(?:^|\n)\s*---+\s*(?:\n|$)/)
      .map((p) => p.trim())
      .filter(Boolean);
    chunks = parts.map((text, idx) => {
      const firstLine = text.split('\n')[0]?.trim() || `Section ${idx + 1}`;
      const label =
        firstLine.length <= 44 ? firstLine : `Section ${String(idx + 1).padStart(2, '0')}`;
      return { label, text };
    });
  } else if (/\n\s*\n/.test(bounded)) {
    // 3. Double blank line paragraphs
    const paragraphs = bounded
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    chunks = paragraphs.map((text, idx) => ({
      label: idx === 0 ? 'Hero / Opening Copy' : `Section ${String(idx + 1).padStart(2, '0')}`,
      text,
    }));
  } else {
    // 4. Wall-of-text fallback: decimal-safe sentence boundaries (or word windows if unpunctuated) every ~230 words
    const wordsTotal = countWords(bounded);
    if (wordsTotal <= 250) {
      chunks = [{ label: 'Section 01 — Full Copy', text: bounded }];
    } else {
      const rawSentences = splitIntoSentencesPreservingTokens(bounded);
      const units: string[] = [];
      for (const s of rawSentences) {
        const trimmed = s.trim();
        if (!trimmed) continue;
        if (countWords(trimmed) > 250) {
          const words = trimmed.split(/\s+/);
          for (let i = 0; i < words.length; i += 230) {
            units.push(words.slice(i, i + 230).join(' '));
          }
        } else {
          units.push(trimmed);
        }
      }
      let current = '';
      let idx = 1;
      for (const unit of units) {
        const nextCandidate = current ? `${current} ${unit}` : unit;
        if (current && countWords(nextCandidate) > 240) {
          chunks.push({
            label: `Section ${String(idx).padStart(2, '0')}`,
            text: current.trim(),
          });
          idx++;
          current = unit;
        } else {
          current = nextCandidate;
        }
      }
      if (current.trim()) {
        chunks.push({
          label: `Section ${String(idx).padStart(2, '0')}`,
          text: current.trim(),
        });
      }
    }
  }

  const truncatedSections = chunks.length > MAX_RAW_SECTIONS;
  const finalChunks = chunks.slice(0, MAX_RAW_SECTIONS);

  const slides: AssetSlide[] = finalChunks.map((chunk, index) => ({
    index,
    label: chunk.label,
    imageDataUrl: null,
    naturalWidth: null,
    naturalHeight: null,
    extractedText: chunk.text,
    wordCount: countWords(chunk.text),
  }));

  const totalWords = slides.reduce((sum, s) => sum + s.wordCount, 0);
  return { slides, truncatedChars, truncatedSections, totalWords };
}

export interface TextHighlightSegment {
  text: string;
  pin: SurgicalPin | null;
}

function normalizeQuoteForMatch(str: string): string {
  return str
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * 3-Tier Safe Plain-Text Matcher for Raw Copy Reader Mode:
 * Tier 1: Exact case-insensitive substring match
 * Tier 2: Normalized whitespace + smart-quote match (maps back to original indices)
 * Tier 3: Unmatched pins returned in `unmatchedPins` for top Section Pin Anchor Rail
 */
export function buildRawCopySegments(
  sourceText: string,
  sectionPins: SurgicalPin[]
): {
  segments: TextHighlightSegment[];
  unmatchedPins: SurgicalPin[];
} {
  const matches: Array<{ start: number; end: number; pin: SurgicalPin }> = [];
  const unmatchedPins: SurgicalPin[] = [];
  const lowerSource = sourceText.toLowerCase();

  for (const pin of sectionPins) {
    const rawQuote = pin.quotedWeakText.replace(/^["“]|["”]$/g, '').trim();
    if (!rawQuote || rawQuote.startsWith('[')) {
      unmatchedPins.push(pin);
      continue;
    }

    let startIdx = lowerSource.indexOf(rawQuote.toLowerCase());
    let matchLen = rawQuote.length;

    if (startIdx === -1) {
      const normQuote = normalizeQuoteForMatch(rawQuote);
      if (normQuote.length >= 6) {
        let normSource = '';
        const origIndices: number[] = [];
        let lastWasSpace = false;
        for (let i = 0; i < sourceText.length; i++) {
          let ch = sourceText[i];
          if (ch === '“' || ch === '”') ch = '"';
          else if (ch === '‘' || ch === '’') ch = "'";
          if (/\s/.test(ch)) {
            if (!lastWasSpace && normSource.length > 0) {
              normSource += ' ';
              origIndices.push(i);
              lastWasSpace = true;
            }
          } else {
            normSource += ch.toLowerCase();
            origIndices.push(i);
            lastWasSpace = false;
          }
        }
        const normPos = normSource.indexOf(normQuote);
        if (normPos !== -1) {
          const mappedStart = origIndices[normPos];
          const mappedEndIdx = origIndices[normPos + normQuote.length - 1];
          if (mappedStart !== undefined && mappedEndIdx !== undefined) {
            startIdx = mappedStart;
            matchLen = mappedEndIdx - mappedStart + 1;
          }
        }
      }
    }

    if (startIdx !== -1 && matchLen > 0) {
      const endIdx = startIdx + matchLen;
      const overlaps = matches.some(
        (m) => !(endIdx <= m.start || startIdx >= m.end)
      );
      if (!overlaps) {
        matches.push({ start: startIdx, end: endIdx, pin });
      } else {
        unmatchedPins.push(pin);
      }
    } else {
      unmatchedPins.push(pin);
    }
  }

  matches.sort((a, b) => a.start - b.start);

  const segments: TextHighlightSegment[] = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) {
      segments.push({ text: sourceText.slice(cursor, m.start), pin: null });
    }
    segments.push({ text: sourceText.slice(m.start, m.end), pin: m.pin });
    cursor = m.end;
  }
  if (cursor < sourceText.length) {
    segments.push({ text: sourceText.slice(cursor), pin: null });
  }

  return { segments, unmatchedPins };
}

export function getActiveRewriteCopy(block: RewriteBlock): string {
  const rank = block.selectedAngleRank;
  const custom = block.customEditedCopy?.[rank];
  if (typeof custom === 'string' && custom.trim().length > 0) {
    return custom;
  }
  const angle = block.angles.find((a) => a.rank === rank) ?? block.angles[0];
  return angle.rewrittenCopy;
}

/**
 * Escapes CommonMark + GFM control syntax (images, links, ATX & Setext headings,
 * thematic breaks, emphasis, code fences, indented code blocks, pipes, ordered-list
 * markers, and GFM bare URL/email autolinks) AND HTML entities so untrusted text
 * renders strictly as literal content in CommonMark/GFM renderers.
 */
export function escapeMarkdownSafe(str: string): string {
  const normalized = str.replace(/\r\n?/g, '\n');
  const mdEscaped = normalized
    .replace(/([\\`*_{}[\]()#+\-=!|~])/g, '\\$1')
    .replace(/(^|\n)([ \t]*\d+)([.)])(\s+|$)/g, '$1$2\\$3$4')
    // Escape ALL URI autolink schemes (http://, https://, ftp://, sftp://, etc.) and mailto:/xmpp:
    .replace(/\b([a-z][a-z0-9.\\+-]*):\/\//gi, '$1\\://')
    .replace(/\b(mailto|xmpp):/gi, '$1\\:')
    .replace(/\bwww\./gi, 'www\\.')
    .replace(/@/g, '\\@');
  const htmlEscaped = escapeHtml(mdEscaped);
  // Neutralize indented code blocks (4+ leading spaces or any leading tab on any line)
  return htmlEscaped.replace(/(^|\n)([ \t]*\t| {4,})/g, (_m, nl: string, rawWs: string) => {
    const expanded = rawWs.replace(/\t/g, '  ');
    return `${nl}&#32;${expanded.slice(1)}`;
  });
}

/**
 * Inline single-line Markdown escaping for headings, list items, blockquotes, and table cells.
 * Collapses ALL embedded line breaks (\r\n, bare \r, \n) to single spaces so user text can never
 * break out of single-line Markdown containers or split GFM table rows.
 */
function escapeMarkdownInline(str: string): string {
  return escapeMarkdownSafe(str.replace(/\r\n?|\n/g, ' '));
}

function escapeMarkdownTableCell(str: string): string {
  return escapeMarkdownInline(str);
}

/**
 * Multiline literal Markdown block helper: keeps visual line breaks inside a single
 * indented/literal flow where NO line can trigger Setext headings (`===`/`---`),
 * ATX headings, indented code blocks, lists, blockquotes, or HTML blocks.
 */
function formatMarkdownMultilineBlock(str: string): string {
  const lines = str.replace(/\r\n?/g, '\n').split('\n');
  const rendered: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const escapedLine = escapeMarkdownSafe(lines[i]);
    if (escapedLine.trim().length === 0) {
      rendered.push('&#8203;');
    } else {
      rendered.push(escapedLine);
    }
  }
  // Join with hard line breaks (`  \n`) inside one paragraph so blank lines cannot create
  // a detached block followed by a Setext underline or indented code block.
  return rendered.join('  \n');
}

export function generateWinnersMarkdown(report: AuditReport): string {
  const lines: string[] = [
    `# DECKSURGEON — Winning Surgical Rewrites: ${escapeMarkdownInline(report.assetTitle)}`,
    `Target ICP: ${escapeMarkdownInline(report.targetIcp)}`,
    `Composite Baseline Score: ${report.compositeScore}/100 (${escapeMarkdownInline(report.verdictBand)})`,
    '',
  ];

  for (const block of report.rewrites) {
    const selected = block.angles.find((a) => a.rank === block.selectedAngleRank) ?? block.angles[0];
    const winningCopy = getActiveRewriteCopy(block);
    lines.push(`## ${escapeMarkdownInline(block.blockLabel)} (${escapeMarkdownInline(selected.angleLabel)})`);
    lines.push(`- **Before (Bleeding):** ${escapeMarkdownInline(block.originalCopy)}`);
    lines.push(`- **After (Selected Winner):**`);
    lines.push('');
    lines.push(formatMarkdownMultilineBlock(winningCopy));
    lines.push('');
    lines.push(`- **Why It Wins:** ${escapeMarkdownInline(selected.rationale)}`);
    lines.push('');
  }

  return lines.join('\n');
}

export function generateFaqMarkdown(report: AuditReport): string {
  const lines: string[] = [
    `# DECKSURGEON — 7-Objection Killer FAQ & Guarantees: ${escapeMarkdownInline(report.assetTitle)}`,
    `Target ICP: ${escapeMarkdownInline(report.targetIcp)}`,
    '',
  ];

  for (const obj of report.objections) {
    const status = obj.proofAssetCompleted ? '[x]' : '[ ]';
    lines.push(`## #${obj.rank} (${obj.killProbabilityPct}% Kill Risk) — ${escapeMarkdownInline(obj.objectionTitle)}`);
    lines.push(`> *Prospect Inner Monologue:* "${escapeMarkdownInline(obj.prospectInnerMonologue)}"`);
    lines.push('');
    lines.push(`**Drop-In Answer:** ${formatMarkdownMultilineBlock(obj.faqAnswerBlock)}`);
    lines.push('');
    lines.push(`**Risk-Reversal / Guarantee:** ${formatMarkdownMultilineBlock(obj.riskReversalGuarantee)}`);
    lines.push('');
    lines.push(`- ${status} **Missing Proof Asset:** ${escapeMarkdownInline(obj.missingProofAsset)}`);
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Generates strictly HTML-escaped, zero-script semantic FAQ markup.
 */
export function generateSafeFaqHtml(report: AuditReport): string {
  const items = report.objections
    .map((obj) => {
      const q = escapeHtml(obj.objectionTitle);
      const a = escapeHtml(obj.faqAnswerBlock);
      const g = escapeHtml(obj.riskReversalGuarantee);
      return [
        '  <details class="decksurgeon-faq-item">',
        `    <summary>${q}</summary>`,
        `    <p>${a}</p>`,
        `    <p><strong>Guarantee:</strong> ${g}</p>`,
        '  </details>',
      ].join('\n');
    })
    .join('\n');

  return [
    `<section class="decksurgeon-faq-block" aria-label="${escapeHtml(report.assetTitle)} FAQ">`,
    `  <h2>Frequently Asked Questions</h2>`,
    items,
    '</section>',
  ].join('\n');
}

export function generateFullPlaybookMarkdown(report: AuditReport): string {
  const bleedCount = report.pins.filter((p) => p.severity === 'bleed').length;
  const clotCount = report.pins.filter((p) => p.severity === 'clot').length;
  const cleanCount = report.pins.filter((p) => p.severity === 'clean').length;

  const lines: string[] = [
    `# DECKSURGEON FORENSIC PLAYBOOK — ${escapeMarkdownInline(report.assetTitle)}`,
    '',
    `- **Audit Date:** ${new Date(report.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}`,
    `- **Asset Type:** ${escapeMarkdownInline(report.assetType)}`,
    `- **Target ICP:** ${escapeMarkdownInline(report.targetIcp)}`,
    `- **Primary Goal:** ${escapeMarkdownInline(report.primaryGoal)}`,
    `- **Composite Score:** **${report.compositeScore}/100 (${escapeMarkdownInline(report.verdictBand)})**`,
    `- **Pin Breakdown:** ${bleedCount} BLEED · ${clotCount} CLOT · ${cleanCount} CLEAN`,
    '',
    '## Executive Summary',
    formatMarkdownMultilineBlock(report.executiveSummary),
    '',
    '## Persona Scorecard',
    '| Persona | Score | Verdict | Biggest Dealbreaker | Top Win |',
    '| :--- | :---: | :--- | :--- | :--- |',
    `| Skeptical Investor / CFO | ${report.personas.cfo.score}/100 | ${escapeMarkdownTableCell(report.personas.cfo.headlineVerdict)} | ${escapeMarkdownTableCell(report.personas.cfo.biggestDealbreaker)} | ${escapeMarkdownTableCell(report.personas.cfo.topWin)} |`,
    `| Distracted 5-Sec Visitor | ${report.personas.visitor.score}/100 | ${escapeMarkdownTableCell(report.personas.visitor.headlineVerdict)} | ${escapeMarkdownTableCell(report.personas.visitor.biggestDealbreaker)} | ${escapeMarkdownTableCell(report.personas.visitor.topWin)} |`,
    `| Direct-Response Copywriter | ${report.personas.copywriter.score}/100 | ${escapeMarkdownTableCell(report.personas.copywriter.headlineVerdict)} | ${escapeMarkdownTableCell(report.personas.copywriter.biggestDealbreaker)} | ${escapeMarkdownTableCell(report.personas.copywriter.topWin)} |`,
    '',
    '## Slide-by-Slide Surgical Pins',
  ];

  for (const slide of report.slides) {
    const slidePins = report.pins.filter((p) => p.slideIndex === slide.index);
    lines.push(`### Slide ${String(slide.index + 1).padStart(2, '0')} — ${escapeMarkdownInline(slide.label)}`);
    if (slidePins.length === 0) {
      lines.push('_No pins flagged on this slide._');
    } else {
      for (const pin of slidePins) {
        lines.push(
          `- **${escapeMarkdownInline(pin.id)} [${escapeMarkdownInline(pin.severity.toUpperCase())} · ${escapeMarkdownInline(pin.persona.toUpperCase())} · +${pin.estimatedLiftPct}% Est. Lift]** (${pin.x}%, ${pin.y}%) — **${escapeMarkdownInline(pin.title)}**`
        );
        lines.push(`  - *Quoted:* ${escapeMarkdownInline(pin.quotedWeakText)}`);
        lines.push(`  - *Diagnosis:* ${escapeMarkdownInline(pin.diagnosis)}`);
        lines.push(`  - *Surgical Fix:* ${escapeMarkdownInline(pin.surgicalFix)}`);
      }
    }
    lines.push('');
  }

  lines.push(generateWinnersMarkdown(report));
  lines.push(generateFaqMarkdown(report));

  return lines.join('\n');
}

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }
  return text.length;
}

export function createPortableSnapshotEnvelope(
  report: AuditReport
): PortableSnapshotEnvelope {
  return {
    format: 'DECKSURGEON_SNAPSHOT',
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    report,
  };
}

export interface RestorableReportExport {
  format: 'DECKSURGEON_SNAPSHOT' | 'DECKSURGEON_VAULT_BACKUP';
  json: string;
  byteLength: number;
  filename: string;
}

/**
 * Serializes a single report into a guaranteed-reimportable portable JSON export:
 * - Emits `DECKSURGEON_SNAPSHOT` v1.0.0 whenever UTF-8 bytes <= 25 MiB (pretty or compact).
 * - Automatically falls back to a restorable 1-report `DECKSURGEON_VAULT_BACKUP` v1.0.0
 *   envelope when a heavy multi-slide report falls between 25 MiB and 200 MiB, ensuring
 *   export and Vault import limits are always 100% self-consistent.
 */
export function createRestorableReportExport(
  report: AuditReport,
  options?: { exportedAt?: string }
): RestorableReportExport {
  const exportedAt = options?.exportedAt ?? new Date().toISOString();
  const baseSlug = sanitizeFilename(report.assetTitle);

  const snapshotEnvelope: PortableSnapshotEnvelope = {
    format: 'DECKSURGEON_SNAPSHOT',
    schemaVersion: '1.0.0',
    exportedAt,
    report,
  };

  const prettySnapshot = JSON.stringify(snapshotEnvelope, null, 2);
  const prettyBytes = getUtf8ByteLength(prettySnapshot);
  if (prettyBytes <= MAX_SNAPSHOT_IMPORT_BYTES) {
    return {
      format: 'DECKSURGEON_SNAPSHOT',
      json: prettySnapshot,
      byteLength: prettyBytes,
      filename: `${baseSlug}.decksurgeon.json`,
    };
  }

  const compactSnapshot = JSON.stringify(snapshotEnvelope);
  const compactBytes = getUtf8ByteLength(compactSnapshot);
  if (compactBytes <= MAX_SNAPSHOT_IMPORT_BYTES) {
    return {
      format: 'DECKSURGEON_SNAPSHOT',
      json: compactSnapshot,
      byteLength: compactBytes,
      filename: `${baseSlug}.decksurgeon.json`,
    };
  }

  const backupEnvelope: PortableVaultBackupEnvelope = {
    format: 'DECKSURGEON_VAULT_BACKUP',
    schemaVersion: '1.0.0',
    exportedAt,
    audits: [report],
  };
  const backupJson = JSON.stringify(backupEnvelope);
  const backupBytes = getUtf8ByteLength(backupJson);
  if (backupBytes <= MAX_VAULT_BACKUP_IMPORT_BYTES) {
    return {
      format: 'DECKSURGEON_VAULT_BACKUP',
      json: backupJson,
      byteLength: backupBytes,
      filename: `${baseSlug}.decksurgeon-backup.json`,
    };
  }

  throw new Error(
    `Audit "${report.assetTitle}" (${Math.round(backupBytes / (1024 * 1024))}MB) exceeds the 200MB portable export safety cap.`
  );
}

export interface BoundedVaultBackupPart {
  envelope: PortableVaultBackupEnvelope;
  json: string;
  byteLength: number;
  partIndex: number;
  totalParts: number;
  backupSetId?: string;
}

/**
 * Splits a Vault backup into one or more independently restorable DECKSURGEON_VAULT_BACKUP
 * v1.0.0 envelopes that strictly obey the importer's exact count and UTF-8 byte limits,
 * tagging multipart sets with a shared `backupSetId` so cross-part v1->v2 parent links
 * reconcile accurately regardless of import order or ID collision remapping.
 */
export function createBoundedVaultBackupParts(
  audits: AuditReport[],
  options?: {
    maxReportsPerPart?: number;
    maxBytesPerPart?: number;
    exportedAt?: string;
    prettyPrint?: boolean;
    backupSetId?: string;
  }
): BoundedVaultBackupPart[] {
  const maxReportsPerPart = Math.max(
    1,
    Math.min(MAX_VAULT_BACKUP_REPORTS, options?.maxReportsPerPart ?? MAX_VAULT_BACKUP_REPORTS)
  );
  const maxBytesPerPart = Math.max(
    4096,
    Math.min(MAX_VAULT_BACKUP_IMPORT_BYTES, options?.maxBytesPerPart ?? MAX_VAULT_BACKUP_IMPORT_BYTES)
  );
  const exportedAt = options?.exportedAt ?? new Date().toISOString();
  const indent = options?.prettyPrint === false ? 0 : 2;
  const candidateBackupSetId = options?.backupSetId ?? `bset_${generateUuid()}`;

  const serializePart = (
    chunk: AuditReport[],
    partIndex?: number,
    totalParts?: number
  ): { envelope: PortableVaultBackupEnvelope; json: string; byteLength: number } => {
    const isMulti = Boolean(totalParts && totalParts > 1);
    const envelope: PortableVaultBackupEnvelope = {
      format: 'DECKSURGEON_VAULT_BACKUP',
      schemaVersion: '1.0.0',
      exportedAt,
      ...(isMulti ? { backupSetId: candidateBackupSetId, partIndex, totalParts } : {}),
      audits: chunk,
    };
    const json = indent > 0 ? JSON.stringify(envelope, null, indent) : JSON.stringify(envelope);
    const byteLength = getUtf8ByteLength(json);
    return { envelope, json, byteLength };
  };

  if (audits.length === 0) {
    const empty = serializePart([]);
    return [{ ...empty, partIndex: 1, totalParts: 1 }];
  }

  // Reserve header overhead for backupSetId + partIndex + totalParts
  const headerReserveBytes = 240;
  const effectiveBudget = Math.max(2048, maxBytesPerPart - headerReserveBytes);

  const chunks: AuditReport[][] = [];
  let currentChunk: AuditReport[] = [];
  let currentEstimatedBytes = 240;

  for (let i = 0; i < audits.length; i++) {
    const report = audits[i];
    const singleJson = indent > 0 ? JSON.stringify(report, null, indent) : JSON.stringify(report);
    const singleBytes = getUtf8ByteLength(singleJson) + 8;

    // Verify a single report itself fits inside the cap
    if (singleBytes + 240 > maxBytesPerPart) {
      const exactSingle = serializePart([report], 1, 2);
      if (exactSingle.byteLength > maxBytesPerPart) {
        throw new Error(
          `Audit "${report.assetTitle}" exceeds the ${Math.round(maxBytesPerPart / (1024 * 1024))}MB single backup part limit.`
        );
      }
    }

    const wouldExceedCount = currentChunk.length >= maxReportsPerPart;
    const wouldExceedBytes =
      currentChunk.length > 0 && currentEstimatedBytes + singleBytes > effectiveBudget;

    if (wouldExceedCount || wouldExceedBytes) {
      chunks.push(currentChunk);
      currentChunk = [report];
      currentEstimatedBytes = 240 + singleBytes;
    } else {
      currentChunk.push(report);
      currentEstimatedBytes += singleBytes;
    }
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  // Final exact serialization & verification against maxBytesPerPart
  const finalChunks: AuditReport[][] = [];
  for (const chunk of chunks) {
    const test = serializePart(chunk, 1, Math.max(2, chunks.length));
    if (test.byteLength <= maxBytesPerPart || chunk.length === 1) {
      if (test.byteLength > maxBytesPerPart) {
        throw new Error(
          `Audit "${chunk[0].assetTitle}" exceeds the ${Math.round(maxBytesPerPart / (1024 * 1024))}MB single backup part limit.`
        );
      }
      finalChunks.push(chunk);
    } else {
      const queue: AuditReport[][] = [chunk];
      while (queue.length > 0) {
        const next = queue.shift()!;
        const probe = serializePart(next, 1, Math.max(2, chunks.length + queue.length + 1));
        if (probe.byteLength <= maxBytesPerPart || next.length === 1) {
          if (probe.byteLength > maxBytesPerPart) {
            throw new Error(
              `Audit "${next[0].assetTitle}" exceeds the backup part byte limit.`
            );
          }
          finalChunks.push(next);
        } else {
          const mid = Math.ceil(next.length / 2);
          queue.unshift(next.slice(mid));
          queue.unshift(next.slice(0, mid));
        }
      }
    }
  }

  const totalParts = finalChunks.length;
  return finalChunks.map((chunk, idx) => {
    const partIndex = idx + 1;
    const built = serializePart(chunk, partIndex, totalParts);
    return {
      ...built,
      partIndex,
      totalParts,
      ...(totalParts > 1 ? { backupSetId: candidateBackupSetId } : {}),
    };
  });
}

export function createPortableVaultBackupEnvelope(
  audits: AuditReport[]
): PortableVaultBackupEnvelope {
  if (audits.length > MAX_VAULT_BACKUP_REPORTS) {
    throw new Error(
      `Single Vault backup envelope is bounded to ${MAX_VAULT_BACKUP_REPORTS} reports (received ${audits.length}). Use createBoundedVaultBackupParts() to split into independently restorable backup parts.`
    );
  }
  const envelope: PortableVaultBackupEnvelope = {
    format: 'DECKSURGEON_VAULT_BACKUP',
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    audits,
  };
  const byteLength = getUtf8ByteLength(JSON.stringify(envelope));
  if (byteLength > MAX_VAULT_BACKUP_IMPORT_BYTES) {
    throw new Error(
      `Single Vault backup envelope exceeds the 200MB safety limit. Use createBoundedVaultBackupParts() to split into independently restorable backup parts.`
    );
  }
  return envelope;
}

const VALID_ASSET_TYPES = new Set<AssetType>(['pitch_deck', 'landing_page', 'raw_copy']);
const VALID_GOALS = new Set<PrimaryGoal>([
  'raise_capital',
  'book_demos',
  'direct_checkout',
  'lead_capture',
]);
const VALID_DEPTHS = new Set<AnalysisDepth>(['standard', 'deep_forensic']);

function restoreBlinkSession(raw: unknown): BlinkTestSession | null {
  if (!isPlainObject(raw)) return null;
  const completedAt =
    typeof raw.completedAt === 'string' && !Number.isNaN(Date.parse(raw.completedAt))
      ? raw.completedAt
      : null;
  if (!completedAt) return null;

  const userWhatAnswer = sanitizePlainText(raw.userWhatAnswer, '', 300);
  const userWhoAnswer = sanitizePlainText(raw.userWhoAnswer, '', 300);
  const userWhyAnswer = sanitizePlainText(raw.userWhyAnswer, '', 300);

  let gutChecks: BlinkTestSession['gutChecks'];
  if (isPlainObject(raw.gutChecks)) {
    const sellsClear = raw.gutChecks.sellsClear as BlinkGutAnswer;
    const buyerObvious = raw.gutChecks.buyerObvious as BlinkGutAnswer;
    const proofVisible = raw.gutChecks.proofVisible as BlinkGutAnswer;
    if (
      VALID_GUT_ANSWERS.has(sellsClear) &&
      VALID_GUT_ANSWERS.has(buyerObvious) &&
      VALID_GUT_ANSWERS.has(proofVisible)
    ) {
      gutChecks = { sellsClear, buyerObvious, proofVisible };
    }
  }

  return {
    completedAt,
    userWhatAnswer,
    userWhoAnswer,
    userWhyAnswer,
    ...(gutChecks ? { gutChecks } : {}),
  };
}

/**
 * Dedicated strict persisted-snapshot report restorer.
 * Does NOT synthesize missing AI fields; validates all nested records, decoded raster bytes,
 * non-empty slide content, and round-trips user edits, Blink sessions, and demo provenance by stable ID.
 */
export function restoreValidatedSnapshotReport(
  rawReport: unknown,
  existingIds: Set<string>
): { ok: true; report: AuditReport; originalId: string | null } | { ok: false; error: string } {
  if (!isPlainObject(rawReport)) {
    return { ok: false, error: 'Import failed: Missing or invalid report object.' };
  }
  const r = rawReport;

  const rawSlides = Array.isArray(r.slides) ? r.slides : [];
  if (rawSlides.length === 0 || rawSlides.length > 20) {
    return {
      ok: false,
      error: 'Import failed: Report must contain between 1 and 20 slides.',
    };
  }

  const slides: AssetSlide[] = [];
  for (let i = 0; i < rawSlides.length; i++) {
    const s = rawSlides[i];
    if (!isPlainObject(s)) {
      return { ok: false, error: `Import failed: Invalid slide at index ${i}.` };
    }
    let imageDataUrl: string | null = null;
    if (s.imageDataUrl !== undefined && s.imageDataUrl !== null && s.imageDataUrl !== '') {
      if (typeof s.imageDataUrl !== 'string' || !isValidRasterDataUrl(s.imageDataUrl)) {
        return {
          ok: false,
          error: `Import blocked: Slide ${i + 1} contains an invalid, corrupted, or non-raster image URL (only valid PNG/JPEG/WebP base64 images are permitted).`,
        };
      }
      imageDataUrl = s.imageDataUrl;
    }
    const extractedText = sanitizePlainText(s.extractedText, '', MAX_RAW_COPY_CHARS);
    if (!imageDataUrl && !extractedText) {
      return {
        ok: false,
        error: `Import failed: Slide ${i + 1} has neither an image nor extracted text.`,
      };
    }

    slides.push({
      index: i,
      label: sanitizePlainText(s.label, `Slide ${i + 1}`, 80),
      imageDataUrl,
      naturalWidth:
        typeof s.naturalWidth === 'number' && Number.isFinite(s.naturalWidth)
          ? clamp(Math.round(s.naturalWidth), 1, 12000)
          : null,
      naturalHeight:
        typeof s.naturalHeight === 'number' && Number.isFinite(s.naturalHeight)
          ? clamp(Math.round(s.naturalHeight), 1, 12000)
          : null,
      extractedText,
      wordCount: countWords(extractedText),
    });
  }

  if (!VALID_ASSET_TYPES.has(r.assetType as AssetType)) {
    return { ok: false, error: 'Import failed: Unsupported or missing assetType.' };
  }
  if (!VALID_GOALS.has(r.primaryGoal as PrimaryGoal)) {
    return { ok: false, error: 'Import failed: Unsupported or missing primaryGoal.' };
  }
  if (!VALID_DEPTHS.has(r.analysisDepth as AnalysisDepth)) {
    return { ok: false, error: 'Import failed: Unsupported or missing analysisDepth.' };
  }

  const assetTitle = sanitizePlainText(r.assetTitle, '', 120);
  const targetIcp = sanitizePlainText(r.targetIcp, '', 200);
  if (!assetTitle || !targetIcp) {
    return { ok: false, error: 'Import failed: Missing assetTitle or targetIcp.' };
  }

  if (r.isDemo !== undefined && typeof r.isDemo !== 'boolean') {
    return {
      ok: false,
      error: 'Import failed: isDemo flag must be a boolean.',
    };
  }

  const rawId = typeof r.id === 'string' ? r.id.trim() : '';

  let restored: AuditReport;
  try {
    restored = postProcessAuditOutput(r, {
      id: rawId || generateUuid(),
      parentAuditId:
        typeof r.parentAuditId === 'string' && existingIds.has(r.parentAuditId)
          ? r.parentAuditId
          : null,
      assetTitle,
      assetType: r.assetType as AssetType,
      targetIcp,
      primaryGoal: r.primaryGoal as PrimaryGoal,
      analysisDepth: r.analysisDepth as AnalysisDepth,
      slides,
      isDemo: r.isDemo === true,
      minPins: 1,
      enforceCoverage: false,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Import failed: ${err instanceof Error ? err.message : 'Invalid audit data structure.'}`,
    };
  }

  // Restore persisted rewrite selections and inline edits by STABLE BLOCK IDENTITY
  // (content fingerprint + explicit ID verified together so reordered blocks never cross-contaminate)
  if (Array.isArray(r.rewrites)) {
    const rawById = new Map<string, Record<string, unknown>>();
    const rawBySig = new Map<string, Record<string, unknown>>();
    for (const rawBlock of r.rewrites) {
      if (!isPlainObject(rawBlock)) continue;
      const sig = `${String(rawBlock.slotType ?? '')}|${sanitizePlainText(rawBlock.blockLabel, '', 64).toLowerCase()}|${sanitizePlainText(rawBlock.originalCopy, '', 600).toLowerCase()}`;
      if (!rawBySig.has(sig)) rawBySig.set(sig, rawBlock);
      if (typeof rawBlock.id === 'string' && rawBlock.id.trim()) {
        rawById.set(rawBlock.id.trim(), rawBlock);
      }
    }

    restored.rewrites = restored.rewrites.map((block) => {
      const sig = `${block.slotType}|${block.blockLabel.toLowerCase()}|${block.originalCopy.toLowerCase()}`;
      const byId = rawById.get(block.id);
      const byIdMatchesContent =
        byId &&
        `${String(byId.slotType ?? '')}|${sanitizePlainText(byId.blockLabel, '', 64).toLowerCase()}|${sanitizePlainText(byId.originalCopy, '', 600).toLowerCase()}` ===
          sig;
      const rb = byIdMatchesContent ? byId : rawBySig.get(sig) ?? byId;
      if (!rb) return block;
      const rank =
        rb.selectedAngleRank === 2 || rb.selectedAngleRank === 3
          ? rb.selectedAngleRank
          : 1;
      const rawEdits = isPlainObject(rb.customEditedCopy) ? rb.customEditedCopy : {};
      return {
        ...block,
        selectedAngleRank: rank,
        customEditedCopy: {
          1:
            typeof rawEdits['1'] === 'string'
              ? sanitizePlainText(rawEdits['1'], '', 750) || null
              : null,
          2:
            typeof rawEdits['2'] === 'string'
              ? sanitizePlainText(rawEdits['2'], '', 750) || null
              : null,
          3:
            typeof rawEdits['3'] === 'string'
              ? sanitizePlainText(rawEdits['3'], '', 750) || null
              : null,
        },
      };
    });
  }

  // Round-trip persisted Blink Test session (including gutChecks)
  restored.lastBlinkTestSession = restoreBlinkSession(r.lastBlinkTestSession);

  // Gate 6: ID Collision & Timestamp Handling
  const isReserved = rawId === 'demo-flowsync-v1' || rawId === 'demo-nexusgrid-v1';
  if (!rawId || existingIds.has(rawId) || isReserved) {
    restored.id = generateUuid();
    if (existingIds.has(rawId) || isReserved) {
      restored.assetTitle = `${restored.assetTitle} (Imported)`.slice(0, 120);
    }
  }
  if (typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt))) {
    restored.createdAt = r.createdAt;
  }
  if (typeof r.updatedAt === 'string' && !Number.isNaN(Date.parse(r.updatedAt))) {
    restored.updatedAt = r.updatedAt;
  }

  return { ok: true, report: restored, originalId: rawId || null };
}

function restoreBackupArray(
  rawAudits: unknown[],
  existingIds: Set<string>,
  options?: {
    backupSetId?: string | null;
    isMultipart?: boolean;
  }
):
  | {
      ok: true;
      format: 'DECKSURGEON_VAULT_BACKUP';
      reports: AuditReport[];
    }
  | { ok: false; error: string } {
  if (rawAudits.length === 0) {
    return {
      ok: false,
      error: 'Import failed: Vault backup contains no audit reports.',
    };
  }
  if (rawAudits.length > MAX_VAULT_BACKUP_REPORTS) {
    return {
      ok: false,
      error: `Import failed: Vault backup exceeds maximum of ${MAX_VAULT_BACKUP_REPORTS} reports per file.`,
    };
  }

  const workingIds = new Set(existingIds);
  const idRemap = new Map<string, string>();
  const rawParentLinks: Array<{
    report: AuditReport;
    originalId: string | null;
    rawParentId: string | null;
  }> = [];

  for (let i = 0; i < rawAudits.length; i++) {
    const rawEntry = rawAudits[i];
    const res = restoreValidatedSnapshotReport(rawEntry, workingIds);
    if (!res.ok) {
      return { ok: false, error: `Backup report #${i + 1}: ${res.error}` };
    }
    workingIds.add(res.report.id);
    if (res.originalId) {
      idRemap.set(res.originalId, res.report.id);
    }
    const rawParentId =
      isPlainObject(rawEntry) && typeof rawEntry.parentAuditId === 'string' && rawEntry.parentAuditId.trim()
        ? rawEntry.parentAuditId.trim()
        : null;
    rawParentLinks.push({ report: res.report, originalId: res.originalId, rawParentId });
  }

  const backupSetId = options?.backupSetId ?? null;
  const isMultipart = Boolean(options?.isMultipart || backupSetId);

  // Re-link intra-backup parentAuditId references using remapped IDs first, then existing Vault IDs.
  // If a parent is not yet present (e.g. resides in another part of a multipart backup), preserve
  // `unresolvedParentId` in `importProvenance` so `reconcileVaultParentLinks()` re-links it as soon
  // as the sibling part is imported (even across ID collision remapping or reverse import order).
  const reports = rawParentLinks.map(({ report, originalId, rawParentId }) => {
    const effectiveOriginalId = originalId ?? report.id;
    let resolvedParentId: string | null = null;
    let unresolvedParentId: string | null = null;

    if (rawParentId) {
      const remapped = idRemap.get(rawParentId);
      if (remapped && remapped !== report.id) {
        resolvedParentId = remapped;
      } else if (!backupSetId && existingIds.has(rawParentId) && rawParentId !== report.id) {
        resolvedParentId = rawParentId;
      } else {
        // Defer resolution to reconcileVaultParentLinks (prioritizes backupSetId + originalId
        // across sibling parts even when destination ID collisions remapped the parent ID)
        unresolvedParentId = rawParentId;
      }
    }

    const needsProvenance =
      isMultipart ||
      Boolean(unresolvedParentId) ||
      (originalId !== null && originalId !== report.id);

    return {
      ...report,
      parentAuditId: resolvedParentId,
      ...(needsProvenance
        ? {
            importProvenance: {
              ...(backupSetId ? { backupSetId } : {}),
              originalId: effectiveOriginalId,
              ...(unresolvedParentId ? { unresolvedParentId } : {}),
            },
          }
        : {}),
    };
  });

  return { ok: true, format: 'DECKSURGEON_VAULT_BACKUP', reports };
}

/**
 * Reconciles cross-part v1 -> v2 `parentAuditId` links across multipart Vault backup imports
 * in EITHER import order (Part 1 child before Part 2 parent, OR Part 1 parent before Part 2 child),
 * including when destination ID collisions remapped parent or child IDs.
 */
export function reconcileVaultParentLinks(
  incomingReports: AuditReport[],
  existingVaultReports: AuditReport[]
): {
  reconciledIncoming: AuditReport[];
  updatedExisting: AuditReport[];
} {
  const resolveTargetId = (
    unresolvedParentId: string,
    childId: string,
    childBackupSetId: string | null | undefined,
    pool: AuditReport[]
  ): string | null => {
    // 1. Exact backupSetId + originalId match (strongest match across ID collisions).
    // When childBackupSetId is present, NEVER fall through to unrelated pre-existing Vault IDs
    // that happen to collide with unresolvedParentId before the sibling backup part is imported.
    if (childBackupSetId) {
      const setMatch = pool.find(
        (candidate) =>
          candidate.id !== childId &&
          candidate.importProvenance?.backupSetId === childBackupSetId &&
          candidate.importProvenance?.originalId === unresolvedParentId
      );
      return setMatch ? setMatch.id : null;
    }

    // 2. Direct current ID match (only for non-multipart standalone imports)
    const directMatch = pool.find(
      (candidate) => candidate.id !== childId && candidate.id === unresolvedParentId
    );
    if (directMatch) return directMatch.id;

    // 3. Unambiguous originalId match (handles legacy multipart splits without backupSetId)
    const origMatches = pool.filter(
      (candidate) =>
        candidate.id !== childId &&
        candidate.importProvenance?.originalId === unresolvedParentId
    );
    if (origMatches.length === 1) {
      return origMatches[0].id;
    }

    return null;
  };

  // Pass A: resolve unresolved parents on incoming reports against existing Vault reports
  const reconciledIncoming = incomingReports.map((report) => {
    const unresolved = report.importProvenance?.unresolvedParentId;
    if (!unresolved || report.parentAuditId) return report;
    const matchedParentId = resolveTargetId(
      unresolved,
      report.id,
      report.importProvenance?.backupSetId,
      existingVaultReports
    );
    if (!matchedParentId) return report;
    return {
      ...report,
      parentAuditId: matchedParentId,
      importProvenance: {
        ...report.importProvenance!,
        unresolvedParentId: null,
      },
    };
  });

  // Pass B: resolve unresolved parents on existing Vault reports against newly arrived incoming reports
  const updatedExisting: AuditReport[] = [];
  for (const existing of existingVaultReports) {
    const unresolved = existing.importProvenance?.unresolvedParentId;
    if (!unresolved || existing.parentAuditId) continue;
    const matchedParentId = resolveTargetId(
      unresolved,
      existing.id,
      existing.importProvenance?.backupSetId,
      reconciledIncoming
    );
    if (!matchedParentId) continue;
    updatedExisting.push({
      ...existing,
      parentAuditId: matchedParentId,
      importProvenance: {
        ...existing.importProvenance!,
        unresolvedParentId: null,
      },
    });
  }

  return { reconciledIncoming, updatedExisting };
}

/**
 * Re-checks a batch of incoming imported reports against the LIVE set of persisted Vault IDs
 * inside a serialized commit section. Guarantees overlapping concurrent imports that share the
 * same source `id` never overwrite one another, while preserving intra-batch `parentAuditId`
 * links and `importProvenance` for multipart Delta reconciliation.
 */
export function deduplicateImportedReportsAgainstLiveVault(
  incomingReports: AuditReport[],
  liveExistingIds: Set<string>
): AuditReport[] {
  const occupiedIds = new Set<string>(liveExistingIds);
  const idRemap = new Map<string, string>();

  const remapped = incomingReports.map((report) => {
    const oldId = report.id;
    const isReserved = oldId === 'demo-flowsync-v1' || oldId === 'demo-nexusgrid-v1';
    if (!oldId || occupiedIds.has(oldId) || isReserved) {
      let freshId = generateUuid();
      while (occupiedIds.has(freshId)) {
        freshId = generateUuid();
      }
      occupiedIds.add(freshId);
      if (oldId) {
        idRemap.set(oldId, freshId);
      }
      const nextTitle = report.assetTitle.endsWith('(Imported)')
        ? report.assetTitle
        : `${report.assetTitle} (Imported)`.slice(0, 120);
      const originalId = report.importProvenance?.originalId ?? (oldId || freshId);
      return {
        ...report,
        id: freshId,
        assetTitle: nextTitle,
        importProvenance: {
          ...(report.importProvenance ?? {}),
          originalId,
        },
      };
    }
    occupiedIds.add(oldId);
    return report;
  });

  if (idRemap.size === 0) {
    return remapped;
  }

  return remapped.map((report) => {
    if (report.parentAuditId && idRemap.has(report.parentAuditId)) {
      const target = idRemap.get(report.parentAuditId)!;
      if (target !== report.id) {
        return { ...report, parentAuditId: target };
      }
    }
    return report;
  });
}

/**
 * Bounded pre-read file classification using only the first <= 4 KiB of the file so
 * oversized single snapshots (25–200 MiB) are rejected BEFORE allocating or parsing the full file.
 */
export function preflightImportFileHeader(
  fileByteSize: number,
  prefixText: string
): { ok: true; kind: 'snapshot' | 'backup' } | { ok: false; error: string } {
  if (fileByteSize <= 0) {
    return { ok: false, error: 'Snapshot file is empty.' };
  }
  if (fileByteSize > MAX_VAULT_BACKUP_IMPORT_BYTES) {
    return {
      ok: false,
      error: 'Import rejected: File exceeds 200MB backup safety cap.',
    };
  }
  if (fileByteSize <= MAX_SNAPSHOT_IMPORT_BYTES) {
    const trimmedSmall = prefixText.trimStart();
    if (
      trimmedSmall.startsWith('[') ||
      /"format"\s*:\s*"DECKSURGEON_VAULT_BACKUP"/.test(trimmedSmall)
    ) {
      return { ok: true, kind: 'backup' };
    }
    return { ok: true, kind: 'snapshot' };
  }

  // Between 25 MiB and 200 MiB: permit ONLY recognized multi-report Vault backups
  const trimmed = prefixText.trimStart();
  if (trimmed.startsWith('[')) {
    return { ok: true, kind: 'backup' };
  }
  if (!trimmed.startsWith('{')) {
    return {
      ok: false,
      error: 'Import failed: Corrupted or invalid JSON syntax.',
    };
  }

  if (/"format"\s*:\s*"DECKSURGEON_SNAPSHOT"/.test(trimmed)) {
    return {
      ok: false,
      error: 'Import rejected: Single snapshot exceeds 25MB safety cap.',
    };
  }

  const isVaultBackupHeader =
    /"format"\s*:\s*"DECKSURGEON_VAULT_BACKUP"/.test(trimmed) ||
    (!/"format"\s*:/.test(trimmed) && /"(?:audits|reports)"\s*:\s*\[/.test(trimmed));

  if (!isVaultBackupHeader) {
    return {
      ok: false,
      error:
        'Import rejected: Files over 25MB must be a DECKSURGEON_VAULT_BACKUP file (single snapshots are capped at 25MB).',
    };
  }

  return { ok: true, kind: 'backup' };
}

/**
 * 6-Gate Defensive Parser for:
 * - `.decksurgeon.json` Single Snapshots (`DECKSURGEON_SNAPSHOT` v1.0.0, max 25 MiB)
 * - `DECKSURGEON_VAULT_BACKUP` v1.0.0 multi-report backups (up to 500 reports, max 200 MiB)
 * - Legacy unversioned Vault backups (`{ format: 'DECKSURGEON_VAULT_BACKUP', exportedAt, audits }`
 *   with no `schemaVersion`, `{ exportedAt?, audits: [...] }`, or top-level `AuditReport[]`)
 */
export function validateAndSanitizeImportPayload(
  rawText: string,
  fileByteSize: number,
  existingIds: Set<string>
):
  | {
      ok: true;
      format: 'DECKSURGEON_SNAPSHOT' | 'DECKSURGEON_VAULT_BACKUP';
      reports: AuditReport[];
    }
  | { ok: false; error: string } {
  // Gate 1: Absolute upper memory cap before JSON parse
  if (fileByteSize > MAX_VAULT_BACKUP_IMPORT_BYTES) {
    return {
      ok: false,
      error: 'Import rejected: File exceeds 200MB backup safety cap.',
    };
  }

  // Gate 2: Safe JSON Parse
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'Import failed: Corrupted or invalid JSON syntax.',
    };
  }

  // Gate 3a: Legacy baseline unversioned array backup (AuditReport[])
  if (Array.isArray(parsed)) {
    return restoreBackupArray(parsed, existingIds);
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Import failed: Expected a snapshot or backup JSON object.' };
  }
  const env = parsed;

  // Gate 3b: Single snapshot envelope (strictly bounded to 25 MiB)
  if (env.format === 'DECKSURGEON_SNAPSHOT') {
    if (fileByteSize > MAX_SNAPSHOT_IMPORT_BYTES) {
      return {
        ok: false,
        error: 'Import rejected: Single snapshot exceeds 25MB safety cap.',
      };
    }
    if (env.schemaVersion !== '1.0.0') {
      return {
        ok: false,
        error:
          'Import failed: Unsupported schemaVersion (expected DECKSURGEON_SNAPSHOT v1.0.0).',
      };
    }
    const res = restoreValidatedSnapshotReport(env.report, existingIds);
    if (!res.ok) return res;
    return { ok: true, format: 'DECKSURGEON_SNAPSHOT', reports: [res.report] };
  }

  // Gate 3c: Versioned OR historical unversioned multi-report Vault backup envelope
  if (env.format === 'DECKSURGEON_VAULT_BACKUP') {
    const isHistoricalUnversioned =
      env.schemaVersion === undefined &&
      typeof env.exportedAt === 'string' &&
      !Number.isNaN(Date.parse(env.exportedAt)) &&
      Array.isArray(env.audits);

    if (env.schemaVersion !== '1.0.0' && !isHistoricalUnversioned) {
      return {
        ok: false,
        error:
          'Import failed: Unsupported schemaVersion (expected DECKSURGEON_VAULT_BACKUP v1.0.0).',
      };
    }
    if (!Array.isArray(env.audits)) {
      return {
        ok: false,
        error: 'Import failed: Vault backup contains no audit reports.',
      };
    }
    const backupSetId =
      typeof env.backupSetId === 'string' && env.backupSetId.trim().length > 0
        ? sanitizePlainText(env.backupSetId, '', 120)
        : null;
    const isMultipart =
      Boolean(backupSetId) ||
      (typeof env.totalParts === 'number' && Number.isFinite(env.totalParts) && env.totalParts > 1);
    return restoreBackupArray(env.audits, existingIds, {
      backupSetId,
      isMultipart,
    });
  }

  // Reject any explicit unsupported schemaVersion even on legacy unformatted envelopes
  if (env.schemaVersion !== undefined && env.schemaVersion !== '1.0.0') {
    return {
      ok: false,
      error: `Import failed: Unsupported schemaVersion "${String(env.schemaVersion)}".`,
    };
  }

  // Gate 3d: Legacy unformatted Vault backup envelope (`{ exportedAt?, audits: [...] }` or `{ reports: [...] }`)
  if (env.format === undefined && Array.isArray(env.audits)) {
    return restoreBackupArray(env.audits, existingIds);
  }
  if (env.format === undefined && Array.isArray(env.reports)) {
    return restoreBackupArray(env.reports, existingIds);
  }

  return {
    ok: false,
    error:
      'Import failed: Unrecognized format (expected DECKSURGEON_SNAPSHOT, DECKSURGEON_VAULT_BACKUP v1.0.0, or legacy Vault backup).',
  };
}

/**
 * Single-snapshot convenience wrapper preserving existing return signature.
 */
export function validateAndSanitizeSnapshotImport(
  rawText: string,
  fileByteSize: number,
  existingIds: Set<string>
): { ok: true; report: AuditReport } | { ok: false; error: string } {
  const res = validateAndSanitizeImportPayload(rawText, fileByteSize, existingIds);
  if (!res.ok) return res;
  if (res.format !== 'DECKSURGEON_SNAPSHOT') {
    return {
      ok: false,
      error: 'Expected a single DECKSURGEON_SNAPSHOT file.',
    };
  }
  return { ok: true, report: res.reports[0] };
}

export interface AuditDeltaSummary {
  compositeDelta: number;
  /** Percentage change relative to v1.compositeScore; null when v1.compositeScore <= 0 (undefined baseline). */
  compositePctChange: number | null;
  cfoDelta: number;
  visitorDelta: number;
  copywriterDelta: number;
  v1Bleeds: number;
  v2Bleeds: number;
  bleedDelta: number;
  v1Clots: number;
  v2Clots: number;
  clotDelta: number;
  v1Cleans: number;
  v2Cleans: number;
  cleanDelta: number;
}

export function computeAuditDelta(v1: AuditReport, v2: AuditReport): AuditDeltaSummary {
  const compositeDelta = v2.compositeScore - v1.compositeScore;
  const compositePctChange =
    v1.compositeScore > 0
      ? Math.round((compositeDelta / v1.compositeScore) * 1000) / 10
      : null;

  const countSev = (report: AuditReport, sev: PinSeverity) =>
    report.pins.filter((p) => p.severity === sev).length;

  const v1Bleeds = countSev(v1, 'bleed');
  const v2Bleeds = countSev(v2, 'bleed');
  const v1Clots = countSev(v1, 'clot');
  const v2Clots = countSev(v2, 'clot');
  const v1Cleans = countSev(v1, 'clean');
  const v2Cleans = countSev(v2, 'clean');

  return {
    compositeDelta,
    compositePctChange,
    cfoDelta: v2.personas.cfo.score - v1.personas.cfo.score,
    visitorDelta: v2.personas.visitor.score - v1.personas.visitor.score,
    copywriterDelta: v2.personas.copywriter.score - v1.personas.copywriter.score,
    v1Bleeds,
    v2Bleeds,
    bleedDelta: v2Bleeds - v1Bleeds,
    v1Clots,
    v2Clots,
    clotDelta: v2Clots - v1Clots,
    v1Cleans,
    v2Cleans,
    cleanDelta: v2Cleans - v1Cleans,
  };
}
