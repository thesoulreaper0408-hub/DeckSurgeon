import type { PersonaId, PinSeverity, PrimaryGoal, VerdictBand } from '../types/audit';

// The server authorizes and meters live generation. Demos and local exports are free.
export const DEMO_UNLIMITED_MODE = false;
export const FREE_TEARDOWNS_LIMIT = 2;
export const FREE_TEARDOWN_LIMIT = FREE_TEARDOWNS_LIMIT;
export const CHECKOUT_PACK_URL = 'https://checkout.decksurgeon.app/5-pack';
export const CHECKOUT_PRO_URL = import.meta.env?.VITE_PRO_CHECKOUT_URL || '';

export const MONETIZATION_CONFIG = {
  DEMO_UNLIMITED_MODE,
  FREE_TEARDOWNS_LIMIT,
  offers: {
    pack: {
      id: 'pack-5',
      title: '5 Deep Teardowns (One-Time Pack)',
      priceLabel: '$29',
      cadenceLabel: 'one-time',
      ctaLabel: '$29 — 5 Deep Teardowns (One-Time Pack)',
      checkoutUrl: CHECKOUT_PACK_URL,
    },
    pro: {
      id: 'pro-monthly',
      title: 'Pro · 20 audits',
      priceLabel: '$29',
      cadenceLabel: '/ month',
      ctaLabel: '$29/month — 20 audit starts',
      checkoutUrl: CHECKOUT_PRO_URL,
    },
  },
} as const;

export const RESERVED_DEMO_IDS = new Set([
  'demo-flowsync-v1',
  'demo-nexusgrid-v1',
]);

export const ICP_QUICK_CHIPS = [
  'Seed / Series A VCs',
  'B2B SaaS VP / Head of Ops',
  'SMB Founders & Agencies',
  'Enterprise CTO / CISO',
] as const;

export const SECTION_LABEL_PRESETS = [
  'Hero Section',
  'Social Proof',
  'Problem',
  'Feature Wall',
  'How It Works',
  'Case Study',
  'Pricing',
  'FAQ',
  'Footer',
] as const;

export const PRIMARY_GOALS: Array<{
  id: PrimaryGoal;
  label: string;
  hint: string;
}> = [
  {
    id: 'raise_capital',
    label: 'Raise Capital',
    hint: 'Biases CFO math, TAM rigor & Series A milestones',
  },
  {
    id: 'book_demos',
    label: 'Book B2B Demos',
    hint: 'Biases pipeline friction, stack proof & buyer ROI',
  },
  {
    id: 'direct_checkout',
    label: 'Direct Checkout',
    hint: 'Biases offer urgency, clarity & risk reversal',
  },
  {
    id: 'lead_capture',
    label: 'Lead Capture',
    hint: 'Biases 5-second hook & low-friction exchange',
  },
];

export const PERSONA_META: Record<
  PersonaId,
  {
    id: PersonaId;
    name: string;
    shortLabel: string;
    code: string;
    color: string;
    tintBg: string;
    tintBorder: string;
    printColor: string;
    shortcutKey: string;
  }
> = {
  cfo: {
    id: 'cfo',
    name: 'Skeptical Investor / CFO',
    shortLabel: 'Investor / CFO',
    code: 'CFO',
    color: '#324E5B',
    tintBg: 'rgba(21, 95, 69, 0.12)',
    tintBorder: 'rgba(21, 95, 69, 0.35)',
    printColor: '#0369A1',
    shortcutKey: '1',
  },
  visitor: {
    id: 'visitor',
    name: 'Distracted 5-Sec Visitor',
    shortLabel: '5-Sec Visitor',
    code: '5SEC',
    color: '#944355',
    tintBg: 'rgba(148, 67, 85, 0.12)',
    tintBorder: 'rgba(148, 67, 85, 0.35)',
    printColor: '#BE123C',
    shortcutKey: '2',
  },
  copywriter: {
    id: 'copywriter',
    name: 'Direct-Response Copywriter',
    shortLabel: 'Copywriter',
    code: 'COPY',
    color: '#665081',
    tintBg: 'rgba(102, 80, 129, 0.12)',
    tintBorder: 'rgba(102, 80, 129, 0.35)',
    printColor: '#7E22CE',
    shortcutKey: '3',
  },
};

export const SEVERITY_META: Record<
  PinSeverity,
  {
    id: PinSeverity;
    label: string;
    color: string;
    tintBg: string;
    tintBorder: string;
    printColor: string;
    description: string;
  }
> = {
  bleed: {
    id: 'bleed',
    label: 'BLEED',
    color: '#A93124',
    tintBg: 'rgba(165, 59, 49, 0.12)',
    tintBorder: 'rgba(165, 59, 49, 0.35)',
    printColor: '#DC2626',
    description: 'Critical conversion hemorrhage',
  },
  clot: {
    id: 'clot',
    label: 'CLOT',
    color: '#81520C',
    tintBg: 'rgba(129, 82, 12, 0.12)',
    tintBorder: 'rgba(129, 82, 12, 0.35)',
    printColor: '#B45309',
    description: 'Medium cognitive friction',
  },
  clean: {
    id: 'clean',
    label: 'CLEAN',
    color: '#276748',
    tintBg: 'rgba(39, 103, 72, 0.12)',
    tintBorder: 'rgba(39, 103, 72, 0.35)',
    printColor: '#047857',
    description: 'Strong converting element',
  },
};

export function getScoreColor(score: number): string {
  if (score < 40) return '#A93124';
  if (score < 60) return '#81520C';
  if (score < 75) return '#324E5B';
  return '#276748';
}

export function getVerdictBandStyle(band: VerdictBand): {
  color: string;
  bg: string;
  border: string;
} {
  switch (band) {
    case 'CRITICAL HEMORRHAGE':
      return {
        color: '#A93124',
        bg: 'rgba(165, 59, 49, 0.12)',
        border: 'rgba(165, 59, 49, 0.35)',
      };
    case 'SEVERE FRICTION':
      return {
        color: '#81520C',
        bg: 'rgba(129, 82, 12, 0.12)',
        border: 'rgba(129, 82, 12, 0.35)',
      };
    case 'SUB-OPTIMAL':
      return {
        color: '#324E5B',
        bg: 'rgba(21, 95, 69, 0.12)',
        border: 'rgba(21, 95, 69, 0.35)',
      };
    case 'SURGICAL READY':
    case 'CATEGORY KILLER':
      return {
        color: '#276748',
        bg: 'rgba(39, 103, 72, 0.12)',
        border: 'rgba(39, 103, 72, 0.35)',
      };
  }
}
