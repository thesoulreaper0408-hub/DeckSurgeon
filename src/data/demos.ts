import type { AuditReport } from '../types/audit';
import { getDemoSlideImages } from '../utils/demoCanvasRenderer';
import { countWords } from '../utils/forensicLogic';

const DEMO_TIMESTAMP = '2026-11-28T15:00:00.000Z';

function buildDemoSlide(
  index: number,
  label: string,
  imageDataUrl: string | null,
  naturalWidth: number,
  naturalHeight: number,
  extractedText: string
) {
  return {
    index,
    label,
    imageDataUrl,
    naturalWidth,
    naturalHeight,
    extractedText,
    wordCount: countWords(extractedText),
  };
}

export function buildFlowSyncDemoReport(opts?: { skipImages?: boolean }): AuditReport {
  const images = opts?.skipImages ? [] : getDemoSlideImages('demo-flowsync-v1');

  return {
    id: 'demo-flowsync-v1',
    schemaVersion: '1.0.0',
    isDemo: true,
    createdAt: DEMO_TIMESTAMP,
    updatedAt: DEMO_TIMESTAMP,
    parentAuditId: null,
    assetTitle: 'FlowSync AI — B2B SaaS Landing Page',
    assetType: 'landing_page',
    targetIcp: 'VP of Revenue Operations at 50–500 person B2B SaaS',
    primaryGoal: 'book_demos',
    analysisDepth: 'standard',
    compositeScore: 41,
    verdictBand: 'SEVERE FRICTION',
    executiveSummary:
      'FlowSync AI buries a potentially useful RevOps automation tool under empty "AI ecosystem" buzzwords, a meaningless abstract purple blob, dead "Learn More" buttons, and an unbacked 10x speed claim. A cold VP of RevOps cannot tell within 5 seconds what system FlowSync integrates with, what painful workflow it eliminates, or why a $399/mo Growth tier justifies migration risk.',
    slides: [
      buildDemoSlide(
        0,
        'Hero Section',
        images[0] ?? null,
        1440,
        900,
        'FlowSync AI. Reimagining Intelligent Workflow Synergy for Modern Teams. FlowSync AI leverages next-generation autonomous intelligence to empower cross-functional departments to streamline operational touchpoints at enterprise scale. Learn More. Request Info. AI Neural Engine. Trusted by Innovative Leaders: ApexCo, NovaTech, Veloce, Stratos, Luminary.'
      ),
      buildDemoSlide(
        1,
        'Feature Wall',
        images[1] ?? null,
        1440,
        900,
        "10x Faster Revenue Velocity Across Every Department. Omni-Channel Orchestration: Harmonize distributed enterprise signals across dynamic touchpoints to unlock end-to-end operational agility. Predictive Synergy Core: Harness autonomous cloud intelligence to proactively elevate cross-team collaboration paradigms in real time. Dynamic Pipeline Enablement: Empower revenue stakeholders with holistic visibility layers designed for modern high-growth organizations. Seamless Cloud Connectors: Bridge legacy ecosystems effortlessly through flexible modular endpoints built for tomorrow's digital scale. Autonomous Insight Layer: Transform fragmented departmental telemetry into actionable executive alignment without manual overhead. Unified Governance Hub: Centralize organizational workflows under a single resilient control plane engineered for modern enterprises."
      ),
      buildDemoSlide(
        2,
        'Pricing',
        images[2] ?? null,
        1440,
        900,
        'Flexible Plans Built for Growth. Starter $99/mo: Core AI tools, Standard support, Email summaries. Get Started. Growth $399/mo: Unlimited Synergy Flows, Priority Routing, Advanced Analytics. Contact Sales. Enterprise Custom: Dedicated Architecture, Custom SLAs, Executive Onboarding. Submit Inquiry. All plans billed annually. No refunds after provisioning.'
      ),
    ],
    blinkTestVerdict: {
      passed: false,
      whatIsItGuess:
        'Some kind of generic AI workflow or team collaboration software—unclear if it replaces Salesforce, Zapier, or Slack.',
      whoIsItForGuess:
        '"Modern teams"—which means everyone and therefore nobody specific.',
      whyCareGuess:
        'No quantified outcome, no urgency, and no clear reason to click "Learn More".',
      coldVisitorVerdict:
        'I closed the tab at 4.2 seconds. The headline is pure buzzword salad and the glowing swirl graphic tells me nothing about how this touches my CRM.',
      topConfusionPinIds: ['PIN-01', 'PIN-02', 'PIN-04'],
    },
    lastBlinkTestSession: null,
    personas: {
      cfo: {
        id: 'cfo',
        score: 39,
        headlineVerdict:
          'Zero ROI math, unverified "10x Faster" claim, and silent on CRM security or migration risk.',
        biggestDealbreaker:
          'Claims "10x Faster Revenue Velocity" with zero customer methodology, baseline metric, or payback period.',
        topWin:
          'Lists self-serve Starter ($99/mo) and Growth ($399/mo) prices publicly instead of hiding every tier.',
        deductions: [
          { rule: 'Unverified 10x speed claim with zero methodology', pointsDeducted: 18 },
          { rule: 'Missing buyer ROI & seat-limit math on Growth tier', pointsDeducted: 16 },
          { rule: 'Unattributed generic customer logos without metrics', pointsDeducted: 15 },
          { rule: 'Zero SOC2 or CRM migration risk coverage', pointsDeducted: 12 },
        ],
      },
      visitor: {
        id: 'visitor',
        score: 44,
        headlineVerdict:
          'Fails the 5-Second Blink Test—could be a CRM, Zapier clone, or calendar app.',
        biggestDealbreaker:
          'Hero headline "Reimagining Intelligent Workflow Synergy for Modern Teams" communicates zero concrete product function.',
        topWin:
          'Clean light-mode whitespace and legible pricing tier columns make scanning Pricing easy.',
        deductions: [
          { rule: 'Fails 5-Second Clarity (WHAT/WHO/WHY missing)', pointsDeducted: 26 },
          { rule: 'Buzzword soup across hero and feature wall', pointsDeducted: 18 },
          { rule: 'Abstract 3D swirl graphic instead of real product UI', pointsDeducted: 12 },
        ],
      },
      copywriter: {
        id: 'copywriter',
        score: 40,
        headlineVerdict:
          'Ego-centric headline, passive feature dumping, dead CTAs, and zero risk reversal.',
        biggestDealbreaker:
          'Primary Hero CTA "Learn More" plus Pricing "Submit Inquiry" scream slow sales cycle with zero value exchange.',
        topWin:
          'Three-column pricing structure naturally frames Growth as the center anchor tier.',
        deductions: [
          { rule: 'Generic, ego-centric Hero headline lacking ICP or outcome', pointsDeducted: 20 },
          { rule: 'Dead, high-friction CTAs ("Learn More", "Request Info", "Submit Inquiry")', pointsDeducted: 18 },
          { rule: 'Passive verbs and empty corporate fog ("leverages", "empower")', pointsDeducted: 12 },
          { rule: 'Missing Proof Stack and zero risk reversal near pricing commitment', pointsDeducted: 10 },
        ],
      },
    },
    pins: [
      {
        id: 'PIN-01',
        slideIndex: 0,
        x: 29,
        y: 29,
        persona: 'visitor',
        severity: 'bleed',
        category: '5-Second Clarity',
        title: 'Buzzword H1 Hides What Product Actually Does',
        quotedWeakText:
          'Reimagining Intelligent Workflow Synergy for Modern Teams',
        diagnosis:
          'A cold VP of RevOps has zero clue what FlowSync does, which CRM it connects to, or what outcome it drives. Empty corporate poetry triggers an instant tab close under 5 seconds.',
        surgicalFix:
          '"Sync Salesforce, HubSpot, and Billing in 15 Minutes—Zero RevOps Engineering."',
        estimatedLiftPct: 24,
      },
      {
        id: 'PIN-02',
        slideIndex: 0,
        x: 28,
        y: 49,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Passive Jargon',
        title: 'Subhead Piles Five Meaningless Verbs Together',
        quotedWeakText:
          'leverages next-generation autonomous intelligence to empower cross-functional departments',
        diagnosis:
          'Passive verbs ("leverages", "empower") and abstract nouns ("operational touchpoints") force high cognitive effort while promising zero measurable relief.',
        surgicalFix:
          '"Eliminate 14 hours/week of manual CSV exports, broken lead routing, and mismatched ARR reports across your GTM stack."',
        estimatedLiftPct: 14,
      },
      {
        id: 'PIN-03',
        slideIndex: 0,
        x: 21,
        y: 65,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Dead CTA',
        title: "Dead 'Learn More' CTA Kills High-Intent Clicks",
        quotedWeakText: 'Learn More / Request Info',
        diagnosis:
          '"Learn More" and "Request Info" signal a sluggish SDR ambush with zero clear payoff. High-intent SaaS buyers want to know the exact format and duration of the next step.',
        surgicalFix:
          'Primary CTA: "Book a 15-Min Live Stack Audit" + Microcopy: "No deck. We map your live CRM leaks on the call."',
        estimatedLiftPct: 19,
      },
      {
        id: 'PIN-04',
        slideIndex: 0,
        x: 74,
        y: 45,
        persona: 'visitor',
        severity: 'bleed',
        category: 'Missing Product Proof',
        title: 'Generic 3D Swirl Replaces Real Product UI',
        quotedWeakText:
          '[Glowing purple-blue abstract 3D swirl labeled AI Neural Engine]',
        diagnosis:
          'Showing a fake futuristic sphere instead of an actual workflow builder or sync log screams vaporware. Technical RevOps buyers judge product maturity from the hero visual in 2 seconds.',
        surgicalFix:
          'Replace the 3D swirl with an annotated live UI screenshot showing a Salesforce-to-Stripe bi-directional sync rule firing in 1.4 seconds with zero errors.',
        estimatedLiftPct: 16,
      },
      {
        id: 'PIN-05',
        slideIndex: 0,
        x: 50,
        y: 87,
        persona: 'cfo',
        severity: 'clot',
        category: 'Weak Proof Stack',
        title: 'Unverified Logos Carry Zero Quantified Proof',
        quotedWeakText:
          'Trusted by Innovative Leaders: ApexCo, NovaTech, Veloce, Stratos, Luminary',
        diagnosis:
          'Logos without numbers, titles, or industry context are wallpaper. A skeptical CFO assumes these are free beta users rather than paying mid-market accounts.',
        surgicalFix:
          '"Trusted by 140+ B2B RevOps teams (Series A–D) · 4.2M CRM records synced daily with 99.98% uptime."',
        estimatedLiftPct: 8,
      },
      {
        id: 'PIN-06',
        slideIndex: 1,
        x: 50,
        y: 15,
        persona: 'cfo',
        severity: 'bleed',
        category: 'Unbacked AI Claim',
        title: 'Unverified 10x Velocity Claim Triggers Skepticism',
        quotedWeakText: '10x Faster Revenue Velocity Across Every Department',
        diagnosis:
          'Throwing out a round "10x" multiplier with zero baseline, sample size, or calculation destroys executive credibility and makes every adjacent claim suspect.',
        surgicalFix:
          '"Cut lead-to-AE routing lag from 47 minutes to 19 seconds (median across 62 SaaS customers, Q1–Q3 audit)."',
        estimatedLiftPct: 15,
      },
      {
        id: 'PIN-07',
        slideIndex: 1,
        x: 50,
        y: 44,
        persona: 'copywriter',
        severity: 'clot',
        category: 'Feature Dumping',
        title: 'Six-Card Jargon Wall Dumps Features Without Outcomes',
        quotedWeakText:
          'Omni-Channel Orchestration / Predictive Synergy Core / Dynamic Pipeline Enablement',
        diagnosis:
          'Six identical dense cards force visitors to decode internal product names instead of seeing which painful bottleneck gets eliminated.',
        surgicalFix:
          'Collapse 6 cards into 3 outcome pillars with real UI mini-frames: (1) Auto-Clean Duplicate Leads, (2) Real-Time Quote-to-Cash Sync, (3) Instant Slack Error Alerts.',
        estimatedLiftPct: 12,
      },
      {
        id: 'PIN-08',
        slideIndex: 2,
        x: 50,
        y: 54,
        persona: 'cfo',
        severity: 'clot',
        category: 'Pricing Friction',
        title: 'Growth Tier Hides Seat Caps And ROI Math',
        quotedWeakText:
          'Growth $399/mo: Unlimited Synergy Flows, Priority Routing, Advanced Analytics',
        diagnosis:
          'At $399/mo, a RevOps leader needs to know record limits, included seats, connector caps, and SOC2 availability before requesting budget approval from finance.',
        surgicalFix:
          'Add explicit limits ("Up to 100k synced records/mo · Unlimited seats · SOC2 Type II included") + ROI anchor ("Replaces ~$1,800/mo in Zapier tasks + contractor hours").',
        estimatedLiftPct: 11,
      },
      {
        id: 'PIN-09',
        slideIndex: 2,
        x: 80,
        y: 76,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Risk Reversal Missing',
        title: "Hostile 'No Refunds' + 'Submit Inquiry' Kills Checkout",
        quotedWeakText:
          'Submit Inquiry / All plans billed annually. No refunds after provisioning.',
        diagnosis:
          'Combining a dead "Submit Inquiry" button with a hostile "No refunds" disclaimer puts 100% of migration risk onto the buyer right at the moment of commitment.',
        surgicalFix:
          'Replace button with "Start 14-Day Sandbox Pilot" and replace disclaimer with: "30-Day Live-Sync Guarantee: If we don\'t cut weekly manual CRM ops by 50% in 30 days, pay $0."',
        estimatedLiftPct: 21,
      },
    ],
    rewrites: [
      {
        id: 'RW-01',
        slotType: 'headline',
        blockLabel: '01. Hero Headline',
        linkedPinId: 'PIN-01',
        originalCopy: 'Reimagining Intelligent Workflow Synergy for Modern Teams',
        whyItBleeds:
          'Zero mention of category, buyer, or outcome; fails the 5-second blink test instantly.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              'Sync Salesforce, HubSpot, and Stripe in 15 Minutes—Zero RevOps Engineering.',
            rationale:
              'Names exact stack integrations, gives a concrete 15-minute time-to-value, and kills engineering-dependency fear.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              'Stop Losing 14 Hours a Week to Broken CRM Zaps and Mismatched ARR Sheets.',
            rationale:
              'Hits the exact weekly operational hemorrhage a VP of RevOps feels every Monday board prep.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              "Zapier Wasn't Built for Revenue Data. Meet the Self-Healing RevOps Sync Engine.",
            rationale:
              'Positions FlowSync against the incumbent duct-tape tool every mid-market SaaS team secretly hates maintaining.',
          },
        ],
      },
      {
        id: 'RW-02',
        slotType: 'subheadline',
        blockLabel: '02. Hero Subheadline',
        linkedPinId: 'PIN-02',
        originalCopy:
          'FlowSync AI leverages next-generation autonomous intelligence to empower cross-functional departments to streamline operational touchpoints at enterprise scale.',
        whyItBleeds:
          'Bloated 18-word corporate fog with passive verbs and zero tangible workflow proof.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              'FlowSync auto-cleans duplicate leads, enforces routing SLAs in under 20 seconds, and reconciles billing-to-CRM data across 140+ B2B SaaS teams.',
            rationale:
              'Replaces empty adjectives with three concrete automated jobs and a quantified 20-second SLA backed by customer count.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              'No brittle webhooks, no weekend CSV cleanups, and no silent sync failures—just verified, audit-ready pipeline data flowing between sales, marketing, and finance.',
            rationale:
              'Names the three exact silent failures that cause RevOps leaders to distrust their dashboards.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              'Skip the 6-month iPaaS implementation. Connect your existing CRM in read-only sandbox mode today and see every broken routing rule before touching production.',
            rationale:
              'Neutralizes enterprise implementation fear by contrasting a 6-month consulting slog against instant sandbox proof.',
          },
        ],
      },
      {
        id: 'RW-03',
        slotType: 'value_bullets',
        blockLabel: '03. Value & Proof Pillars',
        linkedPinId: 'PIN-07',
        originalCopy:
          'Omni-Channel Orchestration · Predictive Synergy Core · Dynamic Pipeline Enablement · Seamless Cloud Connectors',
        whyItBleeds:
          'Abstract internal feature names force buyers to guess what problem gets solved.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              '- Cut lead-to-AE routing lag from 47 minutes to 19 seconds with automated territory & enrichment rules.\n- Auto-reconcile Stripe/NetSuite invoices against Salesforce Opportunities—zero end-of-quarter ARR discrepancies.\n- Instant Slack failure replay catches API schema changes before a single inbound demo drops.',
            rationale:
              'Pairs every technical capability with a hard RevOps KPI (speed-to-lead, ARR accuracy, zero dropped demos).',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              '- Kill duplicate Salesforce records at the gate before AEs waste hours calling the same prospect twice.\n- End "which dashboard is right?" executive fights with one timestamped source of truth across GTM and Finance.\n- Replace fragile 40-step Zapier chains with version-controlled sync rules your RevOps analyst owns without DevOps.',
            rationale:
              'Speaks verbatim to the weekly fires RevOps teams get blamed for by CROs and CFOs.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              '- Zero data-warehouse migration required—works natively on top of your existing Salesforce and HubSpot objects.\n- Flat record-based pricing with unlimited seats—stop getting penalized every time you hire a new SDR.\n- SOC2 Type II & field-level PII redaction baked into the Growth tier, not locked behind a $50k Enterprise upsell.',
            rationale:
              'Attacks the three biggest hidden taxes of incumbent iPaaS competitors (warehouse lock-in, seat tax, security upsells).',
          },
        ],
      },
      {
        id: 'RW-04',
        slotType: 'cta',
        blockLabel: '04. Primary CTA & Risk Reversal',
        linkedPinId: 'PIN-03',
        originalCopy:
          'Learn More · Request Info · All plans billed annually. No refunds after provisioning.',
        whyItBleeds:
          'Zero clarity on what happens after clicking, paired with a punitive anti-buyer refund policy.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              'Book a 15-Min Live Stack Audit -> | Includes a custom leak map of your CRM + 30-Day Live-Sync ROI Guarantee (cut manual ops 50% or pay $0).',
            rationale:
              'Turns a generic demo request into a concrete 15-minute diagnostic deliverable backed by a measurable guarantee.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              'Run a Free Read-Only Sync Health Check -> | Connects in 3 minutes. Exposes broken leads and duplicate contacts without touching production data.',
            rationale:
              'Drops commitment friction to near zero by giving skeptical RevOps buyers safe sandbox proof first.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              "See the Live Sandbox (No SDR Discovery Call Required) -> | Explore real Salesforce-to-Stripe flows instantly. Talk to an engineer only when you're ready.",
            rationale:
              'Directly neutralizes the #1 reason technical B2B buyers bounce off SaaS demo forms: fear of a 30-minute BDR qualification ambush.',
          },
        ],
      },
    ],
    objections: [
      {
        id: 'OBJ-01',
        rank: 1,
        killProbabilityPct: 91,
        persona: 'cfo',
        objectionTitle: 'Will this break our live Salesforce production instance?',
        prospectInnerMonologue:
          "If a startup sync tool corrupts 80,000 Salesforce records mid-quarter, I'm getting fired.",
        faqAnswerBlock:
          'Never. FlowSync connects in strict Read-Only Sandbox Mode first, runs dry-run diffs showing every field change before execution, and maintains 30-day automatic point-in-time rollback snapshots on every sync batch.',
        missingProofAsset:
          'Record a 90-second unedited Loom showing Dry-Run Diff Preview + 1-Click Rollback restoring 5,000 Salesforce records cleanly.',
        riskReversalGuarantee:
          'Zero-Corruption Sandbox Guarantee: Test every sync rule on mirrored staging data for 14 days before enabling a single production write.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-02',
        rank: 2,
        killProbabilityPct: 86,
        persona: 'visitor',
        objectionTitle: "Why shouldn't we just keep using Zapier or Workato?",
        prospectInnerMonologue:
          'We already pay for Zapier and HubSpot native sync—why introduce another vendor?',
        faqAnswerBlock:
          'Zapier triggers one-off tasks with zero schema validation, silent rate-limit drops, and exploding per-task overages. FlowSync is purpose-built for bi-directional RevOps objects with automatic retry queues, deduplication, and flat predictable record tiers—typically cutting monthly sync spend by 40–65%.',
        missingProofAsset:
          'Publish a side-by-side TCO & Failure-Recovery comparison table: FlowSync vs Zapier vs Workato at 100k CRM events/month.',
        riskReversalGuarantee:
          "30-Day Cost & Time Swap Guarantee: If FlowSync doesn't beat your current Zapier bill or cut manual sync fixes by 50% in 30 days, walk away paying $0.",
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-03',
        rank: 3,
        killProbabilityPct: 82,
        persona: 'cfo',
        objectionTitle: 'Will InfoSec block this during procurement?',
        prospectInnerMonologue:
          'Our CISO will spend 4 months reviewing an uncertified AI startup touching customer PII.',
        faqAnswerBlock:
          'FlowSync is SOC2 Type II audited, GDPR/CCPA compliant, encrypts all payloads with AES-256 in transit and at rest, and processes zero customer PII through external LLM training endpoints. Full Trust Center packet downloads in one click.',
        missingProofAsset:
          'Publish a public Security & Trust Center page linking live SOC2 Type II bridge letter, DPA template, and Zero-AI-Training attestation.',
        riskReversalGuarantee:
          '48-Hour Security Questionnaire SLA: Our security engineer completes your vendor SIG/VSAQ within 2 business days or we credit 1 month free.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-04',
        rank: 4,
        killProbabilityPct: 76,
        persona: 'copywriter',
        objectionTitle: "Is 'Book a Demo' just a 30-minute BDR qualification trap?",
        prospectInnerMonologue:
          "I don't have time to answer BANT questions from a junior rep reading slides.",
        faqAnswerBlock:
          'Zero BDR gatekeepers. Every 15-minute Stack Audit is led by a former RevOps engineer who opens the live product within 90 seconds, maps your exact CRM-to-billing bottlenecks, and emails you a written architecture diagram afterward—whether you buy or not.',
        missingProofAsset:
          'Embed an interactive 2-minute ungated clickable product tour directly below the Hero so buyers inspect the UI before booking.',
        riskReversalGuarantee:
          'No-Pitch Guarantee: If we spend more than 2 minutes on company slides instead of your live stack, we send you a $100 Uber Eats credit.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-05',
        rank: 5,
        killProbabilityPct: 71,
        persona: 'cfo',
        objectionTitle: "Where is the real proof behind your '10x' claim?",
        prospectInnerMonologue:
          '10x sounds completely made up. Show me real SaaS peers with audited numbers.',
        faqAnswerBlock:
          'We replaced broad speed claims with audited customer benchmarks: across 62 Series A–D SaaS deployments, median lead-routing latency fell from 47 minutes to 19 seconds and monthly finance reconciliation dropped from 18 hours to 2.5 hours.',
        missingProofAsset:
          'Publish 3 named B2B SaaS case studies with VP RevOps headshots, stack diagrams, and verified before/after time-saved metrics.',
        riskReversalGuarantee:
          'Verified Pilot Scorecard: We baseline your exact routing lag and manual ops hours on Day 1 and audit the delta together on Day 30.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-06',
        rank: 6,
        killProbabilityPct: 64,
        persona: 'cfo',
        objectionTitle: 'What happens if our RevOps engineer quits—can anyone maintain this?',
        prospectInnerMonologue:
          'Last time our ops lead left, nobody understood our custom scripts and everything froze.',
        faqAnswerBlock:
          'Every FlowSync rule compiles into plain-English visual flowcharts with automatic Git-style version history, owner alerts, and built-in documentation. New analysts understand existing sync logic in under 20 minutes—no Python or Apex required.',
        missingProofAsset:
          "Add a 45-second GIF showing FlowSync's auto-generated Visual Rule Map and instant version diff viewer.",
        riskReversalGuarantee:
          'White-Glove Handover Included: Free live onboarding session for any new RevOps hire on your team for the life of your subscription.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-07',
        rank: 7,
        killProbabilityPct: 55,
        persona: 'copywriter',
        objectionTitle: "Why am I locked into annual billing with 'no refunds'?",
        prospectInnerMonologue:
          'Forcing annual upfront with zero exit feels like they know customers churn in Month 2.',
        faqAnswerBlock:
          "You're never trapped. Start on a monthly plan or a risk-free 30-day annual pilot—annual subscribers get a 20% discount plus a full 30-day unconditional refund window after live production go-live.",
        missingProofAsset:
          'Add a Monthly/Annual billing toggle to the Pricing page with clear "Cancel anytime on monthly · 30-day live-sync guarantee on annual" copy.',
        riskReversalGuarantee:
          "30-Day Unconditional Live-Sync Refund: Annual contracts include a contractual Day-30 opt-out with 100% refund if agreed KPIs aren't met.",
        proofAssetCompleted: false,
      },
    ],
  };
}

export function buildNexusGridDemoReport(opts?: { skipImages?: boolean }): AuditReport {
  const images = opts?.skipImages ? [] : getDemoSlideImages('demo-nexusgrid-v1');

  return {
    id: 'demo-nexusgrid-v1',
    schemaVersion: '1.0.0',
    isDemo: true,
    createdAt: DEMO_TIMESTAMP,
    updatedAt: DEMO_TIMESTAMP,
    parentAuditId: null,
    assetTitle: 'NexusGrid — Seed AI Pitch Deck',
    assetType: 'pitch_deck',
    targetIcp: 'Seed / Series A Institutional VCs (Enterprise AI & Infra Partners)',
    primaryGoal: 'raise_capital',
    analysisDepth: 'standard',
    compositeScore: 38,
    verdictBand: 'CRITICAL HEMORRHAGE',
    executiveSummary:
      'NexusGrid commits every fatal Seed-deck sin in four slides: a positioning-free "AI Operating System" title, an embarrassing top-down "$4.2T TAM / just 1% of SAM" slide, an unreadable 14-box buzzword architecture diagram with zero defensible moat, and a $3.5M Ask slide with zero current traction, zero burn/runway math, and zero 18-month Series A milestones. Most Tier-1 partners stop reading at Slide 2.',
    slides: [
      buildDemoSlide(
        0,
        'Slide 01 — Title',
        images[0] ?? null,
        1440,
        810,
        'SEED ROUND 2026. NEXUSGRID — The Autonomous AI Operating System for Global Enterprise Workflows. Unlocking hyper-scalable intelligence across every department with zero friction. Confidential · nexusgrid.ai.'
      ),
      buildDemoSlide(
        1,
        'Slide 02 — Market TAM',
        images[1] ?? null,
        1440,
        810,
        'Massive $4.2 Trillion Market Opportunity. TAM: $4.2T Global Digital Transformation (Gartner). SAM: $840B Global Enterprise Software. SOM: $8.4B. Capturing JUST 1% of SAM = $8.4B Revenue Potential! Unprecedented tailwinds across global enterprises.'
      ),
      buildDemoSlide(
        2,
        'Slide 03 — Architecture',
        images[2] ?? null,
        1440,
        810,
        'Proprietary Next-Gen AI Architecture. Proprietary LLM Mesh, Quantum-Ready Vector Lake, Hyper-Context Bus, Cognitive Token Router, Autonomous Agent Orchestrator, Neural Policy Engine, Multi-Cloud Fabric, Zero-Trust Semantic Core, Self-Optimizing DAG Layer, Dynamic Embedding Matrix, Synthetic Memory Vault, Enterprise Telemetry Mesh, Omni-API Federation Gate, Adaptive Compliance Kernel. Patent-pending architecture delivers 100x scalability with military-grade security.'
      ),
      buildDemoSlide(
        3,
        'Slide 04 — The Ask',
        images[3] ?? null,
        1440,
        810,
        "The Ask: Raising $3.5M Seed. 50% Engineering, 30% Sales & Marketing, 20% Operations. Use of Funds Goals: Accelerate product roadmap, scale go-to-market initiatives, expand enterprise partnerships, dominate global AI category. Let's change the world together! — founders@nexusgrid.ai."
      ),
    ],
    blinkTestVerdict: {
      passed: false,
      whatIsItGuess:
        'Another horizontal "AI Operating System"—no idea what specific enterprise workflow it actually automates.',
      whoIsItForGuess: '"Global Enterprises"—completely unfocused ICP.',
      whyCareGuess:
        'Zero traction metric, zero customer logo, zero wedge explaining why this team beats OpenAI or Microsoft.',
      coldVisitorVerdict:
        'I archive 30 decks a week that say "Autonomous AI OS for Enterprise Workflows." Without a sharp wedge and real numbers on Slide 1, I never make it to the meeting.',
      topConfusionPinIds: ['PIN-01', 'PIN-02', 'PIN-06'],
    },
    lastBlinkTestSession: null,
    personas: {
      cfo: {
        id: 'cfo',
        score: 32,
        headlineVerdict:
          'Instant pass at Slide 2—fake $4.2T top-down TAM, zero traction numbers, and milestone-free $3.5M ask.',
        biggestDealbreaker:
          'Slide 2 claims "$8.4B SOM = Just 1% of $840B SAM" with zero bottom-up ACV × ICP account math.',
        topWin:
          'Explicitly states the $3.5M Seed raise size instead of leaving investors guessing the round target.',
        deductions: [
          { rule: 'Fake top-down $4.2T TAM & "Just 1% of SAM" fallacy', pointsDeducted: 22 },
          { rule: 'Unverified "Proprietary LLM Mesh / Quantum-Ready" moat', pointsDeducted: 18 },
          { rule: 'Milestone-free $3.5M Ask with zero runway or burn math', pointsDeducted: 14 },
          { rule: 'Zero customer traction, MRR, or unit economics anywhere', pointsDeducted: 14 },
        ],
      },
      visitor: {
        id: 'visitor',
        score: 42,
        headlineVerdict:
          'Investors spend ~22 seconds skimming a Seed deck; Slides 1 and 3 fail comprehension completely.',
        biggestDealbreaker:
          "Slide 3's 14-box spaghetti diagram in tiny font is visually unreadable during a partner skim.",
        topWin:
          'Clean dark slide canvas and consistent high-contrast slide titles keep eye flow anchored at top-left.',
        deductions: [
          { rule: 'Fails 5-Second Clarity on Slide 1 (no vertical, buyer, or wedge)', pointsDeducted: 26 },
          { rule: 'Heavy buzzword jargon across all 4 slides', pointsDeducted: 18 },
          { rule: 'Broken visual hierarchy & unreadable 14-box diagram on Slide 3', pointsDeducted: 14 },
        ],
      },
      copywriter: {
        id: 'copywriter',
        score: 40,
        headlineVerdict:
          'Reads like a generic AI wrapper pitch—zero urgency, zero proof stack, and a cringe closing line.',
        biggestDealbreaker:
          'Slide 4 closes with "Let\'s change the world together!" instead of a concrete diligence CTA and round momentum.',
        topWin:
          'Concise Slide 1 visual restraint avoids cramming paragraphs onto the cover.',
        deductions: [
          { rule: 'Generic ego-centric cover title lacking wedge or proof', pointsDeducted: 20 },
          { rule: 'Weak closing CTA with zero diligence hook', pointsDeducted: 18 },
          { rule: 'Unbacked superlatives ("Autonomous AI OS", "Quantum-Ready")', pointsDeducted: 12 },
          { rule: 'Zero proof stack or traction anchors on any slide', pointsDeducted: 10 },
        ],
      },
    },
    pins: [
      {
        id: 'PIN-01',
        slideIndex: 0,
        x: 45,
        y: 40,
        persona: 'visitor',
        severity: 'bleed',
        category: '5-Second Clarity',
        title: "'Autonomous AI OS' Means Nothing To VCs",
        quotedWeakText:
          'The Autonomous AI Operating System for Global Enterprise Workflows',
        diagnosis:
          'Investors see dozens of horizontal "AI OS" decks weekly and equate them with unfocused wrappers. Slide 1 must name the exact vertical, wedge workflow, and buyer in plain English.',
        surgicalFix:
          '"NexusGrid: Autonomous Invoice-to-ERP Exception Resolution for Mid-Market Supply Chains."',
        estimatedLiftPct: 22,
      },
      {
        id: 'PIN-02',
        slideIndex: 0,
        x: 38,
        y: 59,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Buzzword Soup',
        title: 'Cover Subtitle Wastes Prime Real Estate On Fluff',
        quotedWeakText:
          'Unlocking hyper-scalable intelligence across every department with zero friction.',
        diagnosis:
          'Every word is a cliché ("unlocking", "hyper-scalable", "zero friction") that adds zero proof or differentiation. Cover subtitles should deliver the single sharpest traction or ROI hook.',
        surgicalFix:
          '"$420K ARR in 7 months · 11 paying logistics enterprises · Cuts AP exception handling cost by 78%."',
        estimatedLiftPct: 18,
      },
      {
        id: 'PIN-03',
        slideIndex: 0,
        x: 48,
        y: 84,
        persona: 'cfo',
        severity: 'clot',
        category: 'Missing Proof Stack',
        title: 'Empty Cover Footer Misses Instant Credibility Hook',
        quotedWeakText: 'Confidential · nexusgrid.ai',
        diagnosis:
          'Leaving the cover footer bare forces a partner to hunt through slides to see if the team has traction or domain pedigree. Front-loading one undeniable signal earns a full read.',
        surgicalFix:
          'Add concise telemetry strip: "Ex-Palantir & Stripe Infra Founders · $38K MRR (+24% MoM) · SOC2 Type II"',
        estimatedLiftPct: 10,
      },
      {
        id: 'PIN-04',
        slideIndex: 1,
        x: 33,
        y: 31,
        persona: 'cfo',
        severity: 'bleed',
        category: 'Fake TAM Math',
        title: 'Gartner $4.2T Top-Down TAM Destroys Credibility',
        quotedWeakText: 'TAM: $4.2T — Global Digital Transformation (Gartner)',
        diagnosis:
          'Citing a multi-trillion "Digital Transformation" stat tells institutional VCs the founders haven\'t priced their actual ICP or quantified reachable annual contract value.',
        surgicalFix:
          'Delete concentric macro circles. Replace with bottom-up math: "18,400 US/EU mid-market freight & manufacturing firms × $85K ACV = $1.56B Initial Wedge SOM."',
        estimatedLiftPct: 26,
      },
      {
        id: 'PIN-05',
        slideIndex: 1,
        x: 75,
        y: 51,
        persona: 'cfo',
        severity: 'bleed',
        category: '1% Fallacy',
        title: "'Just 1% of SAM' Is An Instant VC Pass",
        quotedWeakText: 'Capturing JUST 1% of SAM = $8.4B Revenue Potential!',
        diagnosis:
          'The "if we just get 1%" slide is the single most mocked cliché in venture capital. It proves you have no bottom-up customer acquisition model or beachhead strategy.',
        surgicalFix:
          'Replace with bottom-up Series A path: "Path to $10M ARR = 118 customers (0.64% of reachable beachhead) at $85K ACV & 4.2-month payback."',
        estimatedLiftPct: 20,
      },
      {
        id: 'PIN-06',
        slideIndex: 2,
        x: 26,
        y: 36,
        persona: 'cfo',
        severity: 'bleed',
        category: 'Unbacked AI Claim',
        title: "'Quantum-Ready Vector Lake' Screams Fake Moat",
        quotedWeakText: 'Proprietary LLM Mesh & Quantum-Ready Vector Lake',
        diagnosis:
          'Dropping "Quantum-Ready" into an enterprise workflow deck triggers an immediate technical BS detector. VCs invest in proprietary workflow data loops, deterministic accuracy, and switching costs—not sci-fi labels.',
        surgicalFix:
          'Replace with real defensibility: "Deterministic ERP Verification Layer trained on 2.1M historical EDI/invoice exceptions—99.4% accuracy vs 81% raw frontier LLM."',
        estimatedLiftPct: 19,
      },
      {
        id: 'PIN-07',
        slideIndex: 2,
        x: 52,
        y: 52,
        persona: 'visitor',
        severity: 'bleed',
        category: 'Visual Clutter',
        title: '14-Box Spaghetti Diagram Fails 3-Second Skim',
        quotedWeakText:
          '[14 overlapping boxes connected by 23 criss-crossing arrows]',
        diagnosis:
          'Partners skim a slide for 5–10 seconds on a laptop or phone. Unreadable micro-box diagrams look defensive—as if complexity is hiding a thin API wrapper.',
        surgicalFix:
          'Simplify to a clean 3-stage left-to-right pipeline: (1) Ingest Messy ERP/EDI Docs -> (2) Policy & Exception Engine (99.4% Verified) -> (3) Auto-Post to NetSuite/SAP with Audit Trail.',
        estimatedLiftPct: 15,
      },
      {
        id: 'PIN-08',
        slideIndex: 2,
        x: 50,
        y: 86,
        persona: 'cfo',
        severity: 'clot',
        category: 'Unverified Benchmark',
        title: "'100x Scalability' Lacks Baseline And Eval Proof",
        quotedWeakText:
          'Patent-pending architecture delivers 100x scalability with military-grade security.',
        diagnosis:
          '"100x" and "military-grade" without concrete latency, throughput, accuracy, or security audit certifications read like amateur marketing copy.',
        surgicalFix:
          '"Production Telemetry: 1.8s p95 resolution latency · 99.4% auto-match precision across 450K live invoices · Zero customer data used for foundation model training."',
        estimatedLiftPct: 11,
      },
      {
        id: 'PIN-09',
        slideIndex: 3,
        x: 71,
        y: 47,
        persona: 'cfo',
        severity: 'bleed',
        category: 'Milestone-Free Ask',
        title: '$3.5M Ask Has Zero 18-Month Series A Milestones',
        quotedWeakText:
          'Accelerate product roadmap, scale go-to-market initiatives, expand enterprise partnerships',
        diagnosis:
          'VCs fund specific de-risking milestones that unlock a $15M+ Series A, not vague "accelerate roadmap" wishes. Current MRR, burn rate, and target ARR are completely missing.',
        surgicalFix:
          '"$3.5M Seed -> 22 Months Runway -> Unlocks Series A by Q3 2028: Grow $420K -> $2.8M ARR (34 Enterprise logos), <12mo CAC payback, NetSuite + SAP native certification."',
        estimatedLiftPct: 25,
      },
      {
        id: 'PIN-10',
        slideIndex: 3,
        x: 50,
        y: 85,
        persona: 'copywriter',
        severity: 'bleed',
        category: 'Dead CTA',
        title: 'Cringe Closing Line Lacks Diligence Next Step',
        quotedWeakText:
          "Let's change the world together! — founders@nexusgrid.ai",
        diagnosis:
          '"Change the world together" signals first-time founder naivety and gives an interested partner zero concrete diligence hook or round momentum.',
        surgicalFix:
          '"$1.9M committed (led by Seed Infra Syndicate + 2 ex-SAP VPs) · Data Room + 3 Live Customer References Ready -> founders@nexusgrid.ai | cal.com/nexusgrid-seed"',
        estimatedLiftPct: 14,
      },
    ],
    rewrites: [
      {
        id: 'RW-01',
        slotType: 'headline',
        blockLabel: '01. Slide 1 Cover Title',
        linkedPinId: 'PIN-01',
        originalCopy:
          'NEXUSGRID — The Autonomous AI Operating System for Global Enterprise Workflows',
        whyItBleeds:
          'Generic horizontal buzzword soup indistinguishable from 100 failed AI wrappers.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              'NexusGrid: Autonomous Invoice-to-ERP Exception Resolution for Supply Chain Finance.',
            rationale:
              'Locks down exact vertical, exact expensive workflow, and exact enterprise buyer in 10 words.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              'Killing the $18B Manual ERP Exception Bottleneck with Deterministic AI Agents.',
            rationale:
              'Frames the exact expensive enterprise bleed first, then names a credible deterministic mechanism.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              'LLMs Hallucinate on Finance Data. NexusGrid Is the Verified Execution Layer for Enterprise ERPs.',
            rationale:
              'Directly preempts the #1 enterprise AI objection (hallucination risk) right on Slide 1.',
          },
        ],
      },
      {
        id: 'RW-02',
        slotType: 'subheadline',
        blockLabel: '02. Cover Positioning & Traction',
        linkedPinId: 'PIN-02',
        originalCopy:
          'Unlocking hyper-scalable intelligence across every department with zero friction.',
        whyItBleeds:
          'Zero traction, zero specificity, zero reason for a Seed partner to keep clicking.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              '$420K ARR in 7 months · 11 mid-market logistics customers · 78% reduction in AP exception cost.',
            rationale:
              'Drops undeniable commercial velocity and customer ROI onto the cover before Slide 2 even opens.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              'Mid-market supply chains waste 19% of finance headcount reconciling mismatched POs, BOLs, and SAP invoices—we resolve 94% autonomously in 1.8 seconds.',
            rationale:
              'Quantifies the operational wound and immediately pairs it with hard system performance.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              'Built by ex-Palantir & Stripe infra engineers: the first ERP agentic layer with cryptographic audit trails and 99.4% verified ledger precision.',
            rationale:
              'Pairs founder-market fit with the exact trust primitive CFOs demand before deploying AI on financial ledgers.',
          },
        ],
      },
      {
        id: 'RW-03',
        slotType: 'value_bullets',
        blockLabel: '03. Bottom-Up Market & Wedge Math',
        linkedPinId: 'PIN-04',
        originalCopy:
          'TAM: $4.2T Global Digital Transformation · SAM: $840B Enterprise Software · Capturing JUST 1% of SAM = $8.4B!',
        whyItBleeds:
          'Classic top-down 1% fallacy that makes institutional investors dismiss the founders\' commercial IQ.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              '- Beachhead SOM ($1.56B): 18,400 US/EU freight & manufacturing firms ($50M–$1B rev) × $85K verified ACV.\n- Expansion TAM ($11.4B): Multi-module expansion into Treasury Reconciliation, Customs Audit, and AR Dispute Resolution ($210K full-suite ACV).\n- Series A Math: Only 34 enterprise logos (0.18% beachhead penetration) takes NexusGrid to $2.8M ARR.',
            rationale:
              'Shows disciplined bottom-up unit economics where Series A requires realistic execution rather than fantasy market share.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              '- Target companies process 40,000+ multi-document invoices/year with a 14% manual exception rate costing $31/exception.\n- NexusGrid captures $85K ACV while returning $340K/year in hard labor & duplicate-payment savings (4.0x Year-1 ROI).\n- Existing RPA bots break on every vendor PDF format change—creating a $1.56B rip-and-replace window right now.',
            rationale:
              'Grounds market size directly in verified per-account economic ROI and an active RPA replacement wave.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              '- We ignore $4T horizontal "AI OS" hype and dominate one ugly, high-retention wedge: ERP financial exceptions (118% NRR).\n- Every resolved exception builds a proprietary cross-vendor ERP discrepancy graph competitors cannot scrape.\n- Once embedded in NetSuite/SAP approval workflows, average enterprise switching cost exceeds 18 months.',
            rationale:
              'Reframes narrow focus as a deliberate wedge-to-moat strategy—exactly how category-defining vertical infra companies win.',
          },
        ],
      },
      {
        id: 'RW-04',
        slotType: 'cta',
        blockLabel: '04. Seed Ask & Diligence Hook',
        linkedPinId: 'PIN-09',
        originalCopy:
          "Raising $3.5M Seed · 50% Eng / 30% S&M / 20% Ops · Let's change the world together!",
        whyItBleeds:
          'Generic budget pie chart with zero runway math, zero Series A milestones, and a naive closing CTA.',
        selectedAngleRank: 1,
        customEditedCopy: { 1: null, 2: null, 3: null },
        angles: [
          {
            rank: 1,
            angleId: 'direct_response_proof',
            angleLabel: 'Direct-Response Proof',
            rewrittenCopy:
              'Raising $3.5M Seed (22-Mo Runway) -> Milestones: $420K to $2.8M ARR (34 Enterprise Logos), SAP S/4HANA Certification, <12-Mo Payback | Data Room & 3 Customer Calls Ready -> founders@nexusgrid.ai',
            rationale:
              'Maps every dollar of Seed capital directly to bankable Series A metrics and hands partners an immediate diligence path.',
          },
          {
            rank: 2,
            angleId: 'pain_mechanism',
            angleLabel: 'Pain-Mechanism',
            rewrittenCopy:
              '$3.5M Seed Allocation: 4 Senior ERP/ML Engineers (SAP + Oracle connectors) + 2 Founding Enterprise AEs -> Unlocks $1.8M Waitlisted Pipeline | Request Live Ledger Demo & Data Room -> founders@nexusgrid.ai',
            rationale:
              'Replaces vague department percentages with concrete hires tied directly to unlocking existing customer demand.',
          },
          {
            rank: 3,
            angleId: 'contrarian_wedge',
            angleLabel: 'Contrarian Wedge',
            rewrittenCopy:
              '$1.9M Committed · $1.6M Remaining for Lead Partner with Enterprise Infra Network -> Zero Burn Bloat ($155K/mo post-close, 22-mo runway to profitability optionality) | Book 20-Min Live Product Audit -> founders@nexusgrid.ai',
            rationale:
              'Signals capital efficiency, round momentum, and selective partner fit instead of begging for meetings.',
          },
        ],
      },
    ],
    objections: [
      {
        id: 'OBJ-01',
        rank: 1,
        killProbabilityPct: 94,
        persona: 'cfo',
        objectionTitle:
          "Isn't this just a thin LLM wrapper that gets crushed in 12 months?",
        prospectInnerMonologue:
          'OpenAI or SAP Joule will ship invoice matching natively next year—where is the real moat?',
        faqAnswerBlock:
          "Foundation models are probabilistic and fail enterprise audit trails at ~81% accuracy on messy 3-way ERP mismatches. NexusGrid's moat is our deterministic verification engine + cross-vendor exception rules graph built on 2.1M historical EDI/PO edge cases, delivering 99.4% auditable accuracy across heterogeneous legacy ERPs that SAP won't integrate with.",
        missingProofAsset:
          'Include an audited Eval Benchmark table in the Data Room comparing NexusGrid (99.4%) vs raw Frontier LLM (81.2%) vs legacy UiPath RPA (67.5%) on 10,000 real blind invoices.',
        riskReversalGuarantee:
          'Technical Diligence Challenge: Give our engineers 500 anonymized messy invoices from any portfolio company—we return verified reconciliation outputs within 48 hours.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-02',
        rank: 2,
        killProbabilityPct: 90,
        persona: 'cfo',
        objectionTitle:
          'Why should I believe your market size after that fake $4.2T TAM slide?',
        prospectInnerMonologue:
          'Founders who put "1% of $840B" on Slide 2 usually haven\'t closed real enterprise contracts.',
        faqAnswerBlock:
          'Our revised bottom-up beachhead counts 18,400 US/EU freight, distribution, and manufacturing companies ($50M–$1B revenue) running NetSuite or SAP with >25K annual invoices. At our verified $85K average ACV, that single wedge represents $1.56B SOM before expanding into AR disputes or treasury.',
        missingProofAsset:
          'Build a bottom-up TAM/SOM Excel tab in the Data Room listing exact NAICS codes, account counts, verified ACV bands, and pipeline conversion rates.',
        riskReversalGuarantee:
          'Transparent Pipeline Audit: Full CRM export of all 42 active enterprise opportunities (stage, ACV, champion title, close date) unlocked in Data Room.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-03',
        rank: 3,
        killProbabilityPct: 86,
        persona: 'cfo',
        objectionTitle:
          'Where is your real traction, retention, and unit economics?',
        prospectInnerMonologue:
          "If MRR and churn aren't on the deck, that usually means they have 2 unpaid pilots and zero revenue.",
        faqAnswerBlock:
          'NexusGrid is at $420K ARR across 11 paying mid-market enterprises (up from $95K ARR 6 months ago), 82% gross margin after inference compute, 0% logo churn, and 118% net revenue retention as initial plants expand to multi-entity rollouts.',
        missingProofAsset:
          'Add a dedicated 1-page Cohort & Unit Economics slide showing MRR waterfall, Gross Margin after LLM/infra COGS, CAC Payback, and NRR.',
        riskReversalGuarantee:
          'Unfiltered Customer References: Direct email/phone access to 3 paying VP Finance champions—zero founder babysitting on reference calls.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-04',
        rank: 4,
        killProbabilityPct: 81,
        persona: 'visitor',
        objectionTitle:
          'Why is your architecture diagram so bloated—are you hiding weak engineering?',
        prospectInnerMonologue:
          'A 14-box "Quantum-Ready Vector Lake" diagram screams buzzword bluffing.',
        faqAnswerBlock:
          'We stripped the marketing jargon down to our actual 3-stage production pipeline: Document & EDI Ingestion -> Deterministic Policy + ML Exception Engine -> Verified ERP Ledger Posting with immutable audit logs. Average p95 resolution latency is 1.8 seconds.',
        missingProofAsset:
          'Replace Slide 3 with a clean 3-stage architecture diagram plus a 2-minute screen recording of a real live NetSuite exception resolving end-to-end.',
        riskReversalGuarantee:
          "Live Architecture Review: 30-minute code & system walkthrough with our CTO and your fund's technical advisor under NDA.",
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-05',
        rank: 5,
        killProbabilityPct: 76,
        persona: 'cfo',
        objectionTitle:
          'How does $3.5M specifically get you to a bankable Series A?',
        prospectInnerMonologue:
          '50% Eng / 30% S&M tells me nothing about burn discipline or when you hit $2.5M+ ARR.',
        faqAnswerBlock:
          '$3.5M provides 22 months of runway at a disciplined $155K average monthly burn. Capital funds 4 senior ERP/ML engineers (shipping SAP S/4HANA + Oracle NetSuite native connectors) and 2 enterprise AEs, explicitly targeting $2.8M ARR across 34 accounts by Month 18—clearing institutional Series A benchmarks with 4 months buffer.',
        missingProofAsset:
          'Include an 18-month Operating Model spreadsheet linking every planned hire to quarterly ARR, pipeline coverage (3.5x), and monthly cash runway.',
        riskReversalGuarantee:
          'Milestone Governance Commitment: Monthly investor telemetry report tracking ARR, gross margin, burn multiple (<1.4x), and runway against plan from Day 1.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-06',
        rank: 6,
        killProbabilityPct: 69,
        persona: 'cfo',
        objectionTitle:
          "Won't 9-month enterprise ERP sales cycles starve a Seed startup of cash?",
        prospectInnerMonologue:
          'Selling to CFOs running SAP usually takes 12 months of procurement and kills Seed companies.',
        faqAnswerBlock:
          'We avoid 12-month IT RFPs by landing via a 14-day Historical Audit Wedge: prospects drop 1,000 past invoices into our sandbox, we uncover $60K–$180K in duplicate payments and coding errors in 48 hours, and CFOs approve the $85K annual contract in a median 44-day sales cycle.',
        missingProofAsset:
          'Document actual sales-cycle timestamps (first touch -> sandbox audit -> signed MSA) for all 11 closed customers inside the Data Room.',
        riskReversalGuarantee:
          'Self-Funding Wedge Proof: Every enterprise pilot is structured to surface hard cash leakage exceeding the annual subscription price before Year-1 invoice.',
        proofAssetCompleted: false,
      },
      {
        id: 'OBJ-07',
        rank: 7,
        killProbabilityPct: 61,
        persona: 'copywriter',
        objectionTitle:
          'Why do CFOs trust a Seed-stage startup inside their mission-critical ERP?',
        prospectInnerMonologue:
          'What if a bug double-pays a $400K vendor invoice or leaks sensitive payroll/AP data?',
        faqAnswerBlock:
          'NexusGrid never initiates bank transfers directly and operates on human-in-the-loop confidence thresholds: exceptions above 99.5% deterministic rule match auto-post with rollback logs; anything below routes to AP sign-off. We hold SOC2 Type II certification and carry $5M Cyber + Tech E&O coverage.',
        missingProofAsset:
          'Upload SOC2 Type II report, Penetration Test executive summary, and $5M Cyber Liability COI to the Investor Data Room.',
        riskReversalGuarantee:
          'Human-in-the-Loop Safe Mode: Zero unapproved ledger writes during the first 30 days of every enterprise deployment; full audit trail exportable for Big-4 auditors.',
        proofAssetCompleted: false,
      },
    ],
  };
}

export interface DemoCaseSummary {
  id: 'demo-flowsync-v1' | 'demo-nexusgrid-v1';
  assetTypeLabel: string;
  unitCountLabel: string;
  compositeScore: number;
  verdictBadge: string;
  title: string;
  summary: string;
}

let cachedDemoSummaries: DemoCaseSummary[] | null = null;

export function getDemoCaseSummaries(): DemoCaseSummary[] {
  if (cachedDemoSummaries) return cachedDemoSummaries;
  const flowsync = buildFlowSyncDemoReport({ skipImages: true });
  const nexus = buildNexusGridDemoReport({ skipImages: true });

  cachedDemoSummaries = [
    {
      id: 'demo-flowsync-v1',
      assetTypeLabel: 'LANDING PAGE',
      unitCountLabel: `${flowsync.slides.length} SECTIONS`,
      compositeScore: flowsync.compositeScore,
      verdictBadge: `${flowsync.compositeScore}/100 BLEED`,
      title: flowsync.assetTitle,
      summary: `${flowsync.pins.length} pinned leaks · ${flowsync.rewrites.length} multi-angle rewrites · ${flowsync.objections.length} ranked RevOps objections`,
    },
    {
      id: 'demo-nexusgrid-v1',
      assetTypeLabel: 'PITCH DECK',
      unitCountLabel: `${nexus.slides.length} SLIDES`,
      compositeScore: nexus.compositeScore,
      verdictBadge: `${nexus.compositeScore}/100 BLEED`,
      title: nexus.assetTitle,
      summary: `${nexus.pins.length} pinned leaks · ${nexus.rewrites.length} multi-angle rewrites · Fake $4.2T TAM & milestone-free ask`,
    },
  ];
  return cachedDemoSummaries;
}
