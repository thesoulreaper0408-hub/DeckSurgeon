export type PersonaId = 'cfo' | 'visitor' | 'copywriter';
export type PinSeverity = 'bleed' | 'clot' | 'clean';
export type AssetType = 'pitch_deck' | 'landing_page' | 'raw_copy';
export type PrimaryGoal =
  | 'raise_capital'
  | 'book_demos'
  | 'direct_checkout'
  | 'lead_capture';
export type AnalysisDepth = 'standard' | 'deep_forensic';
export type VerdictBand =
  | 'CRITICAL HEMORRHAGE'
  | 'SEVERE FRICTION'
  | 'SUB-OPTIMAL'
  | 'SURGICAL READY'
  | 'CATEGORY KILLER';
export type RewriteSlotType =
  | 'headline'
  | 'subheadline'
  | 'value_bullets'
  | 'cta'
  | 'custom';
export type RewriteAngleId =
  | 'direct_response_proof'
  | 'pain_mechanism'
  | 'contrarian_wedge';
export type AppView =
  | 'home'
  | 'intake'
  | 'theatre'
  | 'surgery'
  | 'objections'
  | 'vault';

export interface AssetSlide {
  index: number;
  label: string;
  imageDataUrl: string | null;
  naturalWidth: number | null;
  naturalHeight: number | null;
  extractedText: string;
  wordCount: number;
}

export type DeductionRuleCode =
  | 'FAKE_TAM'
  | 'ZERO_PROOF_OR_ROI'
  | 'FAILED_5SEC_BLINK'
  | 'VAGUE_HERO_HEADLINE'
  | 'DEAD_CTA'
  | 'OTHER';

export interface DeductionItem {
  code?: DeductionRuleCode;
  rule: string;
  pointsDeducted: number;
}

export interface PersonaAssessment {
  id: PersonaId;
  score: number;
  headlineVerdict: string;
  biggestDealbreaker: string;
  topWin: string;
  deductions: DeductionItem[];
  hardCapApplied?: number | null;
  hardCapReason?: string | null;
  incomplete?: boolean;
}

export interface SurgicalPin {
  id: string;
  slideIndex: number;
  x: number;
  y: number;
  persona: PersonaId;
  severity: PinSeverity;
  category: string;
  title: string;
  quotedWeakText: string;
  diagnosis: string;
  surgicalFix: string;
  estimatedLiftPct: number;
}

export interface RewriteAngle {
  rank: 1 | 2 | 3;
  angleId: RewriteAngleId;
  angleLabel: string;
  rewrittenCopy: string;
  rationale: string;
}

export interface RewriteBlock {
  id: string;
  slotType: RewriteSlotType;
  blockLabel: string;
  linkedPinId: string | null;
  slideIndex?: number;
  originalCopy: string;
  whyItBleeds: string;
  selectedAngleRank: 1 | 2 | 3;
  customEditedCopy: Record<1 | 2 | 3, string | null>;
  angles: [RewriteAngle, RewriteAngle, RewriteAngle];
}

export interface ObjectionItem {
  id: string;
  rank: number;
  killProbabilityPct: number;
  persona: PersonaId;
  objectionTitle: string;
  prospectInnerMonologue: string;
  faqAnswerBlock: string;
  missingProofAsset: string;
  riskReversalGuarantee: string;
  proofAssetCompleted: boolean;
}

export interface BlinkTestVerdict {
  passed: boolean;
  whatIsItGuess: string;
  whoIsItForGuess: string;
  whyCareGuess: string;
  coldVisitorVerdict: string;
  topConfusionPinIds: string[];
}

export type BlinkGutAnswer = 'yes' | 'no' | 'unsure';

export interface BlinkTestSession {
  completedAt: string;
  userWhatAnswer: string;
  userWhoAnswer: string;
  userWhyAnswer: string;
  gutChecks?: {
    sellsClear: BlinkGutAnswer;
    buyerObvious: BlinkGutAnswer;
    proofVisible: BlinkGutAnswer;
  };
}

export interface AuditReport {
  id: string;
  schemaVersion: '1.0.0';
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  parentAuditId: string | null;
  assetTitle: string;
  assetType: AssetType;
  targetIcp: string;
  primaryGoal: PrimaryGoal;
  analysisDepth: AnalysisDepth;
  slides: AssetSlide[];
  /** Lightweight Slide 0 thumbnail cached with metadata for fast Vault listing without loading full slide blobs. */
  thumbnailDataUrl?: string | null;
  /** True when all slide imageDataUrls are hydrated in memory; false for lightweight Vault summary records. */
  assetsLoaded?: boolean;
  compositeScore: number;
  verdictBand: VerdictBand;
  executiveSummary: string;
  blinkTestVerdict: BlinkTestVerdict;
  lastBlinkTestSession: BlinkTestSession | null;
  personas: {
    cfo: PersonaAssessment;
    visitor: PersonaAssessment;
    copywriter: PersonaAssessment;
  };
  /** Optional provenance metadata retained across multipart backup imports for cross-part v1->v2 reconciliation. */
  importProvenance?: {
    backupSetId?: string | null;
    originalId: string;
    unresolvedParentId?: string | null;
  };
  pins: SurgicalPin[];
  rewrites: RewriteBlock[];
  objections: ObjectionItem[];
}

export interface PortableSnapshotEnvelope {
  format: 'DECKSURGEON_SNAPSHOT';
  schemaVersion: '1.0.0';
  exportedAt: string;
  report: AuditReport;
}

export interface PortableVaultBackupEnvelope {
  format: 'DECKSURGEON_VAULT_BACKUP';
  schemaVersion: '1.0.0';
  exportedAt: string;
  backupSetId?: string;
  partIndex?: number;
  totalParts?: number;
  audits: AuditReport[];
}

export interface AppGateState {
  demoUnlimitedMode: boolean;
  serverEnforcedGate: boolean;
  proConfigured: boolean;
  proUnlocked: boolean;
  freeTeardownsUsed: number;
  freeTeardownLimit: number;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  message: string;
}
