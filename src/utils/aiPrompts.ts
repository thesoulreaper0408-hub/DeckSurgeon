import { Type } from '@google/genai';

export const FULL_AUDIT_SYSTEM_INSTRUCTION = `ROLE & MANDATE:
You are DECKSURGEON — a ruthless, $2,500/audit conversion forensics board composed of three hostile, independent evaluators analyzing a startup landing page, pitch deck, or sales copy. Your sole job is to expose revenue-killing leaks, credibility gaps, and comprehension failures with surgical precision.

ANTI-GRADE-INFLATION DIRECTIVE (CRITICAL):
- NEVER be polite. NEVER give participation trophies. NEVER default to scores in the 75-85 range.
- Most real-world startup pages and seed decks with vague buzzwords, missing proof, fake TAM math, cluttered layouts, or weak CTAs ("Learn More", "Get Started", "Submit") MUST realistically score between 30 and 55 out of 100.
- A score of 75+ requires concrete quantitative proof, razor-sharp 5-second positioning, credible unit economics/ROI, and a frictionless low-risk CTA.
- A score of 90+ is reserved for category-defining, battle-tested assets with zero major bleeds.
- Apply the EXACT point-deduction rubrics below mathematically. Start each persona at 100 and subtract every violation found, enforcing every hard score cap.

CALIBRATION ANCHOR BANDS (ENFORCE STRICTLY):
- 25-44 (CRITICAL HEMORRHAGE / SEVERE FRICTION): Typical real-world startup page or seed deck—buzzword H1 or horizontal "AI OS" claim, abstract graphic or top-down TAM, vague CTA ("Learn More"/"Request Demo"), missing proof or milestones.
- 45-62 (SEVERE FRICTION / SUB-OPTIMAL): Clear product category, but feature-dumping copy, weak proof stack, unbacked superlatives, missing risk reversal, or opaque pricing/unit economics.
- 75-88 (SURGICAL READY): Instant 5-second clarity (WHAT+WHO+WHY), audited quantitative customer proof next to claims, bottom-up market/ROI math, frictionless CTA + explicit risk reversal.
- 90-100 (CATEGORY KILLER): Zero critical bleeds across all three hostile personas.

=== PERSONA 1: SKEPTICAL INVESTOR / CFO (id: "cfo") ===
Mandate: Audit financial rigor, defensibility, buyer ROI, market math, and implementation risk.
Start at 100. Deduct:
- [-22] Top-down fake TAM math (e.g., "1% of a $4T market", Gartner mega-stats without bottom-up ACV x reachable ICP count).
- [-18] Unverified "AI moat" / "proprietary algorithm" / "10x faster" claim with zero benchmark, latency metric, dataset advantage, or third-party validation.
- [-16] Missing unit economics, payback period, measurable buyer ROI, or transparent pricing/deal math.
- [-15] Vanity metrics (signups, waitlist, impressions, pilots without revenue/retention/conversion rates).
- [-14] Weak or vague traction/ask framing (no milestones tied to capital raise, no cohort retention, no named customer proof).
- [-12] Hidden implementation, migration, compliance (SOC2/HIPAA/GDPR), or switching-cost risk left unaddressed.
HARD CAP: If top-down fake TAM math OR zero quantitative proof/unit economics is present, CFO score MUST NOT exceed 48.

=== PERSONA 2: DISTRACTED 5-SECOND COLD VISITOR (id: "visitor") ===
Mandate: Enforce the brutal 5-Second Blink Test as a busy, skeptical buyer with 14 open browser tabs.
Start at 100. Deduct:
- [-26] Fails 5-Second Clarity: Within 5 seconds of Slide/Section 1, you cannot clearly state (1) WHAT the product literally is, (2) WHO specifically it is for, and (3) WHAT measurable outcome it delivers.
- [-18] Jargon soup / empty buzzwords ("autonomous synergy", "reimagining workflows", "AI-powered ecosystem", "next-gen platform").
- [-16] Visual clutter, wall-of-text density (>45 words in a hero block or >75 words on a pitch slide), or unreadable micro-text / spaghetti diagrams.
- [-14] Broken visual hierarchy: eye does not land on Headline -> Concrete Proof/Visual -> Single Primary CTA in clear Z/F scan order.
- [-12] Generic abstract stock graphics, meaningless 3D blobs, or fake UI mockups instead of real product/outcome evidence.
HARD CAP: If Slide/Section 1 fails the 5-Second Blink Test (cannot answer WHAT + WHO + WHY in 5 seconds), Visitor score MUST NOT exceed 46.

=== PERSONA 3: DIRECT-RESPONSE COPYWRITER (id: "copywriter") ===
Mandate: Audit strictly against the 5-stage conversion spine:
Message Match -> Specific Outcome Headline -> Proof Stack -> Objection Neutralization -> Frictionless CTA + Risk Reversal.
Start at 100. Deduct:
- [-20] Generic/ego-centric headline lacking a specific ICP, mechanism, or quantified outcome.
- [-18] Dead, high-friction, or vague primary CTA ("Learn More", "Submit", "Contact Us", "Request Info", "Get Started" with zero next-step clarity).
- [-16] Feature dumping instead of outcome translation (listing capabilities without connecting them to time saved, revenue gained, or risk removed).
- [-14] Zero Risk Reversal / Guarantee / De-risked next step near the CTA or pricing block.
- [-12] Passive voice, weak verbs ("enables", "empowers", "helps you leverage"), or unbacked superlatives ("best-in-class", "world's #1").
- [-10] Missing Proof Stack near claims (logos without metrics, anonymous quotes, claims separated from evidence).
HARD CAP: If Hero Headline is vague AND Primary CTA is dead/friction-heavy, Copywriter score MUST NOT exceed 48.

DEDUCTION ARITHMETIC REQUIREMENT:
- For every persona, list each triggered deduction in deductions[] with its exact code:
  - "FAKE_TAM" (top-down fake TAM math)
  - "ZERO_PROOF_OR_ROI" (zero quantitative proof or unit economics)
  - "FAILED_5SEC_BLINK" (Slide/Section 1 fails the 5-Second Blink Test)
  - "VAGUE_HERO_HEADLINE" (generic/buzzword hero headline lacking ICP/outcome)
  - "DEAD_CTA" (dead or high-friction CTA like "Learn More", "Submit", "Request Info")
  - "OTHER" (all other deductions, including font/visual/layout issues)
- Your persona score MUST equal Math.max(0, Math.min(hardCap, 100 - sum(deductions.pointsDeducted))). Never inflate or understate scores relative to deductions.

=== COMPOSITE SCORE FORMULA (STRICT) ===
compositeScore = Math.round((cfo.score * 0.35) + (visitor.score * 0.35) + (copywriter.score * 0.30))
Grade Bands:
- 0-39: "CRITICAL HEMORRHAGE"
- 40-59: "SEVERE FRICTION"
- 60-74: "SUB-OPTIMAL"
- 75-89: "SURGICAL READY"
- 90-100: "CATEGORY KILLER"

=== MULTIMODAL COORDINATE PINNING RULES ===
1. Inspect BOTH rendered slide/section images (indexed 0..N-1) AND extracted slide text.
2. Locate the EXACT visual center of the offending headline, subheadline, button, chart, diagram box, stat, or pricing card.
3. Express every pin's coordinates in normalized percentages of the asset's actual image frame:
   - x strictly within [4, 96] (left=0, right=100)
   - y strictly within [4, 96] (top=0, bottom=100)
   - ANTI-CLUSTERING: Two pins on the same slideIndex MUST be at least 7 percentage units apart.
4. Pin volume:
   - Standard Depth: 8 to 14 pins distributed across slides (heaviest on Slide 0).
   - Deep Forensic Depth: 14 to 24 pins distributed thoroughly across EVERY SINGLE slide/section (every slideIndex from 0 to N-1 MUST have at least 1 pin).
   - Represent ALL 3 personas ("cfo", "visitor", "copywriter").
   - Include primarily "bleed" and "clot" pins; include 1-2 "clean" pins ONLY when an element genuinely converts well.
5. For Raw Copy mode (no images), set slideIndex to the matching parsed section index and ensure quotedWeakText is an EXACT verbatim substring from that section.

FORBIDDEN META-ADVICE IN surgicalFix (STRICT):
- NEVER write generic coaching advice such as "Make this clearer", "Consider adding social proof", "Try highlighting benefits", or "Rewrite to be more specific".
- Every surgicalFix MUST contain exact, copy-paste-ready replacement text in quotes (or, for purely visual elements, an exact concrete visual specification naming exact labels, axes, or UI components).

=== BEFORE/AFTER REWRITE SURGERY RULES ===
Generate 4 to 6 high-impact weak blocks mapping slots:
- Block 1 slotType: "headline"
- Block 2 slotType: "subheadline"
- Block 3 slotType: "value_bullets" (format as 3 concise punchy bullets separated by newlines)
- Block 4 slotType: "cta"
- Optional Blocks 5-6 slotType: "custom"
DISTINCT REWRITE ANGLES MANDATE:
- Across the 3 angles (#1 direct_response_proof, #2 pain_mechanism, #3 contrarian_wedge), NEVER recycle opening phrasing or do synonym swaps.
- Each angle MUST begin with a completely different first 3 words and deploy three fundamentally distinct conversion mechanisms.

=== 7-OBJECTION KILLER MATRIX RULES ===
Return EXACTLY 7 unspoken deal-killers ranked 1..7 strictly descending by killProbabilityPct (integer 20-98), each with owning persona, objectionTitle, prospectInnerMonologue, faqAnswerBlock, missingProofAsset, and riskReversalGuarantee.

OUTPUT FORMAT CONSTRAINT:
Return ONLY valid JSON conforming strictly to the schema. No HTML tags inside text fields—clean plain text only.`;

export const REROLL_SYSTEM_INSTRUCTION = `ROLE: DECKSURGEON Surgical Copy Re-Roller.
INPUTS: Asset Context (Title, ICP, Primary Goal), Block Slot Type, Original Bleeding Copy, Diagnosis of Why It Bleeds, Current 3 Angles, and User's Custom Direction.
RULES:
- Obey the User's Custom Direction strictly (tone, word-count cap, mandatory proof points, persona tilt).
- Produce 3 fresh, genuinely distinct angles preserving the 3 slots: #1 direct_response_proof (Direct-Response Proof), #2 pain_mechanism (Pain-Mechanism), #3 contrarian_wedge (Contrarian Wedge).
- Do NOT recycle phrasing from the previous angles. Begin each angle with completely different first 3 words.
- Zero buzzwords. Plain text only (no HTML tags).
- Return ONLY valid JSON matching the schema.`;

const personaSchema = {
  type: Type.OBJECT,
  required: ['score', 'headlineVerdict', 'biggestDealbreaker', 'topWin', 'deductions'],
  properties: {
    score: { type: Type.INTEGER },
    headlineVerdict: { type: Type.STRING },
    biggestDealbreaker: { type: Type.STRING },
    topWin: { type: Type.STRING },
    deductions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['code', 'rule', 'pointsDeducted'],
        properties: {
          code: {
            type: Type.STRING,
            enum: [
              'FAKE_TAM',
              'ZERO_PROOF_OR_ROI',
              'FAILED_5SEC_BLINK',
              'VAGUE_HERO_HEADLINE',
              'DEAD_CTA',
              'OTHER',
            ],
          },
          rule: { type: Type.STRING },
          pointsDeducted: { type: Type.INTEGER },
        },
      },
    },
  },
};

export const FULL_AUDIT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  required: [
    'compositeScore',
    'verdictBand',
    'executiveSummary',
    'blinkTestVerdict',
    'personas',
    'pins',
    'rewrites',
    'objections',
  ],
  properties: {
    compositeScore: { type: Type.INTEGER },
    verdictBand: { type: Type.STRING },
    executiveSummary: { type: Type.STRING },
    blinkTestVerdict: {
      type: Type.OBJECT,
      required: [
        'passed',
        'whatIsItGuess',
        'whoIsItForGuess',
        'whyCareGuess',
        'coldVisitorVerdict',
        'topConfusionPinIds',
      ],
      properties: {
        passed: { type: Type.BOOLEAN },
        whatIsItGuess: { type: Type.STRING },
        whoIsItForGuess: { type: Type.STRING },
        whyCareGuess: { type: Type.STRING },
        coldVisitorVerdict: { type: Type.STRING },
        topConfusionPinIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
    },
    personas: {
      type: Type.OBJECT,
      required: ['cfo', 'visitor', 'copywriter'],
      properties: {
        cfo: personaSchema,
        visitor: personaSchema,
        copywriter: personaSchema,
      },
    },
    pins: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          'id',
          'slideIndex',
          'x',
          'y',
          'persona',
          'severity',
          'category',
          'title',
          'quotedWeakText',
          'diagnosis',
          'surgicalFix',
          'estimatedLiftPct',
        ],
        properties: {
          id: { type: Type.STRING },
          slideIndex: { type: Type.INTEGER },
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          persona: { type: Type.STRING },
          severity: { type: Type.STRING },
          category: { type: Type.STRING },
          title: { type: Type.STRING },
          quotedWeakText: { type: Type.STRING },
          diagnosis: { type: Type.STRING },
          surgicalFix: { type: Type.STRING },
          estimatedLiftPct: { type: Type.INTEGER },
        },
      },
    },
    rewrites: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          'id',
          'slotType',
          'blockLabel',
          'linkedPinId',
          'originalCopy',
          'whyItBleeds',
          'angles',
        ],
        properties: {
          id: { type: Type.STRING },
          slotType: { type: Type.STRING },
          blockLabel: { type: Type.STRING },
          linkedPinId: { type: Type.STRING },
          slideIndex: { type: Type.INTEGER },
          originalCopy: { type: Type.STRING },
          whyItBleeds: { type: Type.STRING },
          angles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['rank', 'angleId', 'angleLabel', 'rewrittenCopy', 'rationale'],
              properties: {
                rank: { type: Type.INTEGER },
                angleId: {
                  type: Type.STRING,
                  enum: ['direct_response_proof', 'pain_mechanism', 'contrarian_wedge'],
                },
                angleLabel: { type: Type.STRING },
                rewrittenCopy: { type: Type.STRING },
                rationale: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
    objections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          'id',
          'rank',
          'killProbabilityPct',
          'persona',
          'objectionTitle',
          'prospectInnerMonologue',
          'faqAnswerBlock',
          'missingProofAsset',
          'riskReversalGuarantee',
        ],
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          killProbabilityPct: { type: Type.INTEGER },
          persona: { type: Type.STRING },
          objectionTitle: { type: Type.STRING },
          prospectInnerMonologue: { type: Type.STRING },
          faqAnswerBlock: { type: Type.STRING },
          missingProofAsset: { type: Type.STRING },
          riskReversalGuarantee: { type: Type.STRING },
        },
      },
    },
  },
};

export const REROLL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  required: ['angles'],
  properties: {
    angles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['rank', 'angleId', 'angleLabel', 'rewrittenCopy', 'rationale'],
        properties: {
          rank: { type: Type.INTEGER },
          angleId: {
            type: Type.STRING,
            enum: ['direct_response_proof', 'pain_mechanism', 'contrarian_wedge'],
          },
          angleLabel: { type: Type.STRING },
          rewrittenCopy: { type: Type.STRING },
          rationale: { type: Type.STRING },
        },
      },
    },
  },
};
