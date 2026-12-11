/**
 * Programmatic HTML5 Canvas -> Raster PNG Data URL Renderer for Built-In Demos.
 * Guarantees 100% raster-safe PNG data URIs (compatible with defensive JSON import)
 * AND pixel-accurate alignment with every pin's normalized (x, y) coordinates!
 */

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return [canvas, ctx];
}

// =========================================================================
// DEMO 1: FlowSync AI — 3 Sections @ 1440x900 Light SaaS UI
// =========================================================================

function renderFlowSyncSlide0(): string | null {
  const W = 1440;
  const H = 900;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  // Clean light SaaS canvas
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Subtle top navbar (y: 0..81 -> 0..9%)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, 81);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 81);
  ctx.lineTo(W, 81);
  ctx.stroke();

  // Logo left
  ctx.fillStyle = '#4F46E5';
  drawRoundedRect(ctx, 110, 24, 32, 32, 8);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 16px sans-serif';
  ctx.fillText('F', 120, 46);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 20px sans-serif';
  ctx.fillText('FlowSync AI', 154, 47);

  // Center nav links
  ctx.fillStyle = '#64748B';
  ctx.font = '500 15px sans-serif';
  ['Platform', 'Solutions', 'Pricing', 'Resources'].forEach((item, i) => {
    ctx.fillText(item, 510 + i * 115, 46);
  });

  // Right Login button
  ctx.strokeStyle = '#CBD5E1';
  drawRoundedRect(ctx, 1245, 22, 85, 36, 6);
  ctx.stroke();
  ctx.fillStyle = '#334155';
  ctx.font = '600 14px sans-serif';
  ctx.fillText('Login', 1268, 45);

  // Subtle eyebrow pill above H1
  ctx.fillStyle = '#EEF2FF';
  drawRoundedRect(ctx, 115, 118, 268, 30, 15);
  ctx.fill();
  ctx.strokeStyle = '#C7D2FE';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#4F46E5';
  ctx.font = '700 12px sans-serif';
  ctx.fillText('NEXT-GEN ENTERPRISE AI PLATFORM', 132, 138);

  // Hero H1 (x: 8..52% = 115..748, y: 20..38% = 180..342, center (29%, 29%) = (418, 261))
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 48px sans-serif';
  const h1Lines = wrapTextLines(
    ctx,
    'Reimagining Intelligent Workflow Synergy for Modern Teams',
    630
  );
  h1Lines.forEach((line, idx) => {
    ctx.fillText(line, 115, 215 + idx * 58);
  });

  // Hero Subhead (x: 8..50% = 115..720, y: 42..55% = 378..495, center (28%, 49%) = (403, 441))
  ctx.fillStyle = '#475569';
  ctx.font = '400 20px sans-serif';
  const subLines = wrapTextLines(
    ctx,
    'FlowSync AI leverages next-generation autonomous intelligence to empower cross-functional departments to streamline operational touchpoints at enterprise scale.',
    600
  );
  subLines.forEach((line, idx) => {
    ctx.fillText(line, 115, 405 + idx * 31);
  });

  // Primary CTA "Learn More" (x: 115..489 -> exact center 302px = 21.0%, y: 552..616 -> center 584px = 64.9%)
  const gradBtn = ctx.createLinearGradient(115, 550, 489, 620);
  gradBtn.addColorStop(0, '#6366F1');
  gradBtn.addColorStop(1, '#8B5CF6');
  ctx.fillStyle = gradBtn;
  drawRoundedRect(ctx, 115, 552, 374, 64, 10);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Learn More', 302, 591);

  // Secondary CTA "Request Info" (x: 509..729, y: 552..616)
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, 509, 552, 220, 64, 10);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#334155';
  ctx.font = '600 18px sans-serif';
  ctx.fillText('Request Info', 619, 591);
  ctx.textAlign = 'left';

  // Right Hero Generic Abstract 3D Swirl (x: 56..92% = 806..1325, y: 18..72% = 162..648, center (74%, 45%) = (1065, 405))
  ctx.fillStyle = '#EEF2FF';
  drawRoundedRect(ctx, 806, 162, 519, 486, 20);
  ctx.fill();
  ctx.strokeStyle = '#C7D2FE';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const cx = 1065;
  const cy = 385;
  // Concentric generic purple/blue glowing swirl rings
  const halo = ctx.createRadialGradient(cx, cy, 20, cx, cy, 185);
  halo.addColorStop(0, 'rgba(139, 92, 246, 0.55)');
  halo.addColorStop(0.5, 'rgba(59, 130, 246, 0.30)');
  halo.addColorStop(1, 'rgba(99, 102, 241, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 185, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((i * Math.PI) / 6);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(99, 102, 241, 0.7)' : 'rgba(168, 85, 247, 0.55)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 145, 58, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Center glossy orb
  const orb = ctx.createRadialGradient(cx - 18, cy - 18, 8, cx, cy, 62);
  orb.addColorStop(0, '#E0E7FF');
  orb.addColorStop(0.4, '#818CF8');
  orb.addColorStop(1, '#4338CA');
  ctx.fillStyle = orb;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  // Label below swirl
  ctx.fillStyle = '#4338CA';
  ctx.font = '700 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AI Neural Engine', cx, 590);
  ctx.fillStyle = '#64748B';
  ctx.font = '400 14px sans-serif';
  ctx.fillText('Next-Gen Autonomous Processing Core', cx, 616);
  ctx.textAlign = 'left';

  // Bottom Logo Strip (x: 10..90%, y: 82..92% = 738..828, center (50%, 87%) = (720, 783))
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 725, W, 175);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 725);
  ctx.lineTo(W, 725);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 13px sans-serif';
  ctx.fillText('TRUSTED BY INNOVATIVE LEADERS', W / 2, 764);

  const logos = ['ApexCo', 'NovaTech', 'Veloce', 'Stratos', 'Luminary'];
  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 24px sans-serif';
  logos.forEach((name, idx) => {
    const lx = 260 + idx * 230;
    ctx.fillText(name, lx, 822);
  });
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

function renderFlowSyncSlide1(): string | null {
  const W = 1440;
  const H = 900;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Top Claim Banner (x: 12..88% = 172..1267, y: 8..22% = 72..198, center (50%, 15%) = (720, 135))
  ctx.fillStyle = '#1E1B4B';
  drawRoundedRect(ctx, 172, 68, 1096, 132, 14);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#A5B4FC';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('PLATFORM CAPABILITIES', W / 2, 108);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 36px sans-serif';
  ctx.fillText('10x Faster Revenue Velocity Across Every Department', W / 2, 158);
  ctx.textAlign = 'left';

  // 3x2 Feature Grid (Row 1: y: 30..57% = 270..513, Row 2: y: 61..88% = 549..792)
  // Cols: x: 8..33% (115..475), 37..63% (533..907), 67..92% (965..1325)
  const cards = [
    {
      title: 'Omni-Channel Orchestration',
      body: 'Harmonize distributed enterprise signals across dynamic touchpoints to unlock end-to-end operational agility.',
    },
    {
      title: 'Predictive Synergy Core',
      body: 'Harness autonomous cloud intelligence to proactively elevate cross-team collaboration paradigms in real time.',
    },
    {
      title: 'Dynamic Pipeline Enablement',
      body: 'Empower revenue stakeholders with holistic visibility layers designed for modern high-growth organizations.',
    },
    {
      title: 'Seamless Cloud Connectors',
      body: "Bridge legacy ecosystems effortlessly through flexible modular endpoints built for tomorrow's digital scale.",
    },
    {
      title: 'Autonomous Insight Layer',
      body: 'Transform fragmented departmental telemetry into actionable executive alignment without manual overhead.',
    },
    {
      title: 'Unified Governance Hub',
      body: 'Centralize organizational workflows under a single resilient control plane engineered for modern enterprises.',
    },
  ];

  const colXs = [115, 533, 965];
  const colWs = [360, 374, 360];
  const rowYs = [270, 549];
  const cardH = 243;

  cards.forEach((card, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const x = colXs[col];
    const y = rowYs[row];
    const w = colWs[col];

    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, x, y, w, cardH, 12);
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Clean SaaS geometric icon badge
    ctx.fillStyle = '#EEF2FF';
    drawRoundedRect(ctx, x + 28, y + 26, 40, 40, 8);
    ctx.fill();
    ctx.strokeStyle = '#6366F1';
    ctx.lineWidth = 2;
    if (idx % 3 === 0) {
      ctx.strokeRect(x + 39, y + 37, 18, 18);
    } else if (idx % 3 === 1) {
      ctx.beginPath();
      ctx.arc(x + 48, y + 46, 9, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(x + 38, y + 53);
      ctx.lineTo(x + 48, y + 37);
      ctx.lineTo(x + 58, y + 53);
      ctx.closePath();
      ctx.stroke();
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 20px sans-serif';
    ctx.fillText(card.title, x + 28, y + 100);

    ctx.fillStyle = '#64748B';
    ctx.font = '400 15px sans-serif';
    const lines = wrapTextLines(ctx, card.body, w - 56);
    lines.forEach((line, lIdx) => {
      ctx.fillText(line, x + 28, y + 132 + lIdx * 24);
    });
  });

  return canvas.toDataURL('image/png');
}

function renderFlowSyncSlide2(): string | null {
  const W = 1440;
  const H = 900;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Header (y: 7..16%)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 38px sans-serif';
  ctx.fillText('Flexible Plans Built for Growth', W / 2, 106);
  ctx.fillStyle = '#64748B';
  ctx.font = '400 16px sans-serif';
  ctx.fillText('Choose the synergy tier that scales with your organization', W / 2, 140);
  ctx.textAlign = 'left';

  const tiers = [
    {
      x: 115,
      w: 360,
      name: 'Starter',
      price: '$99',
      cadence: '/mo',
      featured: false,
      bullets: ['Core AI tools', 'Standard support', 'Email summaries'],
      cta: 'Get Started',
    },
    {
      x: 533,
      w: 374,
      name: 'Growth',
      price: '$399',
      cadence: '/mo',
      featured: true,
      bullets: ['Unlimited Synergy Flows', 'Priority Routing', 'Advanced Analytics'],
      cta: 'Contact Sales',
    },
    {
      x: 965,
      w: 360,
      name: 'Enterprise',
      price: 'Custom',
      cadence: '',
      featured: false,
      bullets: ['Dedicated Architecture', 'Custom SLAs', 'Executive Onboarding'],
      cta: 'Submit Inquiry',
    },
  ];

  tiers.forEach((t) => {
    const y = 198;
    const h = 540;
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, t.x, y, t.w, h, 14);
    ctx.fill();
    ctx.strokeStyle = t.featured ? '#6366F1' : '#E2E8F0';
    ctx.lineWidth = t.featured ? 3 : 1.5;
    ctx.stroke();

    if (t.featured) {
      ctx.fillStyle = '#EEF2FF';
      drawRoundedRect(ctx, t.x + t.w - 135, y + 22, 110, 26, 6);
      ctx.fill();
      ctx.fillStyle = '#4F46E5';
      ctx.font = '700 11px sans-serif';
      ctx.fillText('MOST POPULAR', t.x + t.w - 122, y + 39);
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 22px sans-serif';
    ctx.fillText(t.name, t.x + 32, y + 54);

    ctx.font = '800 46px sans-serif';
    ctx.fillText(t.price, t.x + 32, y + 124);
    if (t.cadence) {
      const priceW = ctx.measureText(t.price).width;
      ctx.fillStyle = '#64748B';
      ctx.font = '500 20px sans-serif';
      ctx.fillText(t.cadence, t.x + 36 + priceW, y + 122);
    }

    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(t.x + 32, y + 158);
    ctx.lineTo(t.x + t.w - 32, y + 158);
    ctx.stroke();

    // Bullets area (y: 44..64% = 396..576, center y=486 = 54%)
    t.bullets.forEach((b, bIdx) => {
      const by = y + 215 + bIdx * 52;
      ctx.strokeStyle = t.featured ? '#4F46E5' : '#64748B';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(t.x + 36, by - 6);
      ctx.lineTo(t.x + 41, by - 1);
      ctx.lineTo(t.x + 50, by - 11);
      ctx.stroke();
      ctx.fillStyle = '#334155';
      ctx.font = '500 17px sans-serif';
      ctx.fillText(b, t.x + 62, by);
    });

    // CTA button (y: 72..79% = 648..711 -> y+452 = 650, h=58)
    ctx.fillStyle = t.featured ? '#4F46E5' : '#0F172A';
    drawRoundedRect(ctx, t.x + 32, 650, t.w - 64, 58, 8);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t.cta, t.x + t.w / 2, 685);
    ctx.textAlign = 'left';
  });

  // Footer Bar (y: 86..92% = 774..828)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 15px sans-serif';
  ctx.fillText('All plans billed annually. No refunds after provisioning.', W / 2, 814);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

// =========================================================================
// DEMO 2: NexusGrid — 4 Keynote Slides @ 1440x810 Dark Deck Aesthetic
// =========================================================================

function drawDarkSlideBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number, slideNum: string) {
  ctx.fillStyle = '#0A0D14';
  ctx.fillRect(0, 0, W, H);

  // Subtle dark grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= W; gx += 72) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 0; gy <= H; gy += 72) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Top-right slide index
  ctx.fillStyle = '#475569';
  ctx.font = '600 14px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`NEXUSGRID // ${slideNum}`, W - 70, 56);
  ctx.textAlign = 'left';
}

function renderNexusSlide0(): string | null {
  const W = 1440;
  const H = 810;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  drawDarkSlideBackdrop(ctx, W, H, '01 / 04');

  // Top-left seed pill (x: 8..22%, y: 12..17%)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  drawRoundedRect(ctx, 115, 97, 195, 36, 4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.stroke();
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 14px monospace';
  ctx.fillText('SEED ROUND · 2026', 135, 120);

  // Main Center-Left Title (x: 8..82% = 115..1180, y: 30..50% = 243..405, center (45%, 40%) = (648, 324))
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 54px sans-serif';
  const titleLines = wrapTextLines(
    ctx,
    'NEXUSGRID — The Autonomous AI Operating System for Global Enterprise Workflows',
    1050
  );
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 115, 290 + idx * 66);
  });

  // Subtitle (x: 8..72%, y: 54..64% = 437..518, center (38%, 59%) = (547, 478))
  ctx.fillStyle = '#94A3B8';
  ctx.font = '400 24px sans-serif';
  ctx.fillText(
    'Unlocking hyper-scalable intelligence across every department with zero friction.',
    115,
    486
  );

  // Bottom footer bar (x: 8..92%, y: 80..89% = 648..720, center (48%, 84%) = (691, 680))
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  drawRoundedRect(ctx, 115, 646, 1210, 68, 8);
  ctx.fill();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 16px monospace';
  ctx.fillText('Confidential · nexusgrid.ai', 142, 686);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.fillText('PRE-REVENUE · INVESTOR PREVIEW DECK', 691, 686);
  ctx.textAlign = 'right';
  ctx.fillText('SAN FRANCISCO, CA', 1296, 686);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

function renderNexusSlide1(): string | null {
  const W = 1440;
  const H = 810;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  drawDarkSlideBackdrop(ctx, W, H, '02 / 04');

  // Slide Header
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 38px sans-serif';
  ctx.fillText('Massive $4.2 Trillion Market Opportunity', 115, 112);

  // Left concentric circles (x: 12..54%, y: 24..84%)
  const cx = 475; // 33% of 1440

  // Outer TAM ring (center y=31% = 251 top label)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, 445, 248, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Middle SAM ring (label at y=53% = 429)
  ctx.fillStyle = 'rgba(139, 92, 246, 0.16)';
  ctx.strokeStyle = 'rgba(139, 92, 246, 0.65)';
  ctx.beginPath();
  ctx.arc(cx, 505, 175, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Inner SOM circle (label at y=72% = 583)
  ctx.fillStyle = 'rgba(16, 185, 129, 0.24)';
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
  ctx.beginPath();
  ctx.arc(cx, 578, 92, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 22px monospace';
  ctx.fillText('TAM: $4.2T', cx, 258);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 15px sans-serif';
  ctx.fillText('Global Digital Transformation (Gartner)', cx, 282);

  ctx.fillStyle = '#C4B5FD';
  ctx.font = '700 20px monospace';
  ctx.fillText('SAM: $840B', cx, 422);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 14px sans-serif';
  ctx.fillText('Global Enterprise Software', cx, 446);

  ctx.fillStyle = '#34D399';
  ctx.font = '800 22px monospace';
  ctx.fillText('SOM: $8.4B', cx, 585);
  ctx.textAlign = 'left';

  // Right callout box (x: 59..91% = 850..1310, y: 30..82% = 243..664, headline center (75%, 51%) = (1080, 413))
  ctx.fillStyle = '#111827';
  drawRoundedRect(ctx, 850, 245, 460, 420, 12);
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 14px monospace';
  ctx.fillText('CONSERVATIVE CAPTURE MODEL', 886, 294);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 32px sans-serif';
  const claimLines = wrapTextLines(
    ctx,
    'Capturing JUST 1% of SAM = $8.4B Revenue Potential!',
    390
  );
  claimLines.forEach((line, idx) => {
    ctx.fillText(line, 886, 352 + idx * 44);
  });

  // Fake hockey-stick bar chart below the 1% claim
  const bars = [
    { yr: 'Y1', h: 16, val: '$1M' },
    { yr: 'Y2', h: 36, val: '$12M' },
    { yr: 'Y3', h: 74, val: '$110M' },
    { yr: 'Y4', h: 122, val: '$840M' },
    { yr: 'Y5', h: 162, val: '$8.4B' },
  ];
  const baseLineY = 630;
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(886, baseLineY);
  ctx.lineTo(1274, baseLineY);
  ctx.stroke();

  bars.forEach((bar, bIdx) => {
    const bx = 900 + bIdx * 74;
    const by = baseLineY - bar.h;
    ctx.fillStyle = bIdx === 4 ? '#10B981' : '#38BDF8';
    drawRoundedRect(ctx, bx, by, 44, bar.h, 4);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '700 11px monospace';
    ctx.fillText(bar.val, bx + 22, by - 6);
    ctx.fillStyle = '#64748B';
    ctx.fillText(bar.yr, bx + 22, baseLineY + 18);
  });
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

function renderNexusSlide2(): string | null {
  const W = 1440;
  const H = 810;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  drawDarkSlideBackdrop(ctx, W, H, '03 / 04');

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 36px sans-serif';
  ctx.fillText('Proprietary Next-Gen AI Architecture', 115, 108);

  // Diagram outer container (x: 8..92%, y: 22..76% = 178..616)
  ctx.fillStyle = '#0D121D';
  drawRoundedRect(ctx, 115, 178, 1210, 438, 10);
  ctx.fill();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Exact 14 micro-boxes across the 3 clusters specified in Audit Corrections
  const boxes = [
    // Top-left cluster (center near 26%, 36% = (374, 291))
    { x: 145, y: 215, w: 205, h: 48, label: 'Proprietary LLM Mesh' },
    { x: 375, y: 215, w: 225, h: 48, label: 'Quantum-Ready Vector Lake' },
    { x: 145, y: 295, w: 190, h: 48, label: 'Hyper-Context Bus' },
    { x: 360, y: 295, w: 210, h: 48, label: 'Cognitive Token Router' },
    // Center tangled web (center near 52%, 52% = (749, 421))
    { x: 615, y: 245, w: 240, h: 48, label: 'Autonomous Agent Orchestrator' },
    { x: 525, y: 365, w: 200, h: 48, label: 'Neural Policy Engine' },
    { x: 755, y: 365, w: 185, h: 48, label: 'Multi-Cloud Fabric' },
    { x: 475, y: 445, w: 220, h: 48, label: 'Zero-Trust Semantic Core' },
    { x: 720, y: 445, w: 225, h: 48, label: 'Self-Optimizing DAG Layer' },
    { x: 585, y: 530, w: 235, h: 48, label: 'Dynamic Embedding Matrix' },
    // Right & Lower Cluster
    { x: 985, y: 215, w: 225, h: 48, label: 'Synthetic Memory Vault' },
    { x: 1010, y: 315, w: 240, h: 48, label: 'Enterprise Telemetry Mesh' },
    { x: 995, y: 425, w: 235, h: 48, label: 'Omni-API Federation Gate' },
    { x: 965, y: 525, w: 250, h: 48, label: 'Adaptive Compliance Kernel' },
  ];

  // Draw 20 criss-crossing spaghetti arrows first
  const connections: Array<[number, number]> = [
    [0, 1], [0, 2], [0, 4], [1, 3], [1, 4], [1, 10],
    [2, 5], [2, 7], [3, 5], [3, 6], [4, 5], [4, 6],
    [4, 10], [4, 11], [5, 7], [5, 8], [6, 8], [6, 11],
    [7, 9], [8, 12], [9, 13], [10, 12], [11, 13],
  ];

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.5;
  for (const [fromIdx, toIdx] of connections) {
    const a = boxes[fromIdx];
    const b = boxes[toIdx];
    ctx.beginPath();
    ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
    ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
    ctx.stroke();
  }

  // Draw boxes on top
  boxes.forEach((b, idx) => {
    ctx.fillStyle = idx < 4 ? '#172554' : idx < 10 ? '#1E1B4B' : '#1E293B';
    drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 6);
    ctx.fill();
    ctx.strokeStyle = idx < 4 ? '#38BDF8' : idx < 10 ? '#A855F7' : '#64748B';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(b.label, b.x + b.w / 2, b.y + 28);
  });
  ctx.textAlign = 'left';

  // Bottom footnote strip (x: 10..90%, y: 82..90% = 664..729, center (50%, 86%) = (720, 696))
  ctx.fillStyle = '#111827';
  drawRoundedRect(ctx, 144, 664, 1152, 64, 8);
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 18px sans-serif';
  ctx.fillText(
    'Patent-pending architecture delivers 100x scalability with military-grade security.',
    W / 2,
    702
  );
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

function renderNexusSlide3(): string | null {
  const W = 1440;
  const H = 810;
  const created = createCanvas(W, H);
  if (!created) return null;
  const [canvas, ctx] = created;

  drawDarkSlideBackdrop(ctx, W, H, '04 / 04');

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 38px sans-serif';
  ctx.fillText('The Ask: Raising $3.5M Seed', 115, 112);

  // Left generic pie chart (x: 10..44%, y: 28..76%, center (27%, 52%) = (389, 421))
  const pieCx = 360;
  const pieCy = 400;
  const pieR = 148;

  const slices = [
    { start: 0, end: Math.PI, color: '#38BDF8', label: '50% Engineering' },
    { start: Math.PI, end: Math.PI * 1.6, color: '#A855F7', label: '30% Sales & Marketing' },
    { start: Math.PI * 1.6, end: Math.PI * 2, color: '#64748B', label: '20% Operations' },
  ];

  slices.forEach((s) => {
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.moveTo(pieCx, pieCy);
    ctx.arc(pieCx, pieCy, pieR, s.start, s.end);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0A0D14';
    ctx.lineWidth = 3;
    ctx.stroke();

    const mid = (s.start + s.end) / 2;
    const lx = pieCx + Math.cos(mid) * (pieR * 0.6);
    const ly = pieCy + Math.sin(mid) * (pieR * 0.6);
    ctx.fillStyle = '#090B0E';
    ctx.font = '800 16px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(s.label.split(' ')[0], lx, ly + 6);
  });
  ctx.textAlign = 'left';

  // Legend below pie
  slices.forEach((s, idx) => {
    const ly = 582 + idx * 24;
    ctx.fillStyle = s.color;
    ctx.fillRect(215, ly - 11, 14, 14);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 15px monospace';
    ctx.fillText(s.label, 240, ly);
  });

  // Right empty-promise box (x: 52..91% = 749..1310, y: 28..66% = 227..535, center (71%, 47%) = (1022, 381))
  ctx.fillStyle = '#111827';
  drawRoundedRect(ctx, 749, 227, 561, 308, 12);
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 14px monospace';
  ctx.fillText('USE OF FUNDS GOALS', 785, 274);

  const goals = [
    '• Accelerate product roadmap',
    '• Scale go-to-market initiatives',
    '• Expand enterprise partnerships',
    '• Dominate global AI category',
  ];
  ctx.fillStyle = '#F1F5F9';
  ctx.font = '600 22px sans-serif';
  goals.forEach((g, idx) => {
    ctx.fillText(g, 785, 332 + idx * 48);
  });

  // Bottom CTA bar (x: 10..90%, y: 79..90% = 640..729, center (50%, 85%) = (720, 688))
  ctx.fillStyle = '#1E1B4B';
  drawRoundedRect(ctx, 144, 646, 1152, 82, 10);
  ctx.fill();
  ctx.strokeStyle = '#6366F1';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 24px sans-serif';
  ctx.fillText("Let's change the world together! — founders@nexusgrid.ai", W / 2, 696);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

const cachedImages: Record<string, string[]> = {};

export function getDemoSlideImages(demoId: 'demo-flowsync-v1' | 'demo-nexusgrid-v1'): Array<string | null> {
  if (cachedImages[demoId]) {
    return cachedImages[demoId];
  }
  if (demoId === 'demo-flowsync-v1') {
    const imgs = [renderFlowSyncSlide0(), renderFlowSyncSlide1(), renderFlowSyncSlide2()];
    if (imgs.every((x) => typeof x === 'string')) {
      cachedImages[demoId] = imgs as string[];
    }
    return imgs;
  }
  const imgs = [
    renderNexusSlide0(),
    renderNexusSlide1(),
    renderNexusSlide2(),
    renderNexusSlide3(),
  ];
  if (imgs.every((x) => typeof x === 'string')) {
    cachedImages[demoId] = imgs as string[];
  }
  return imgs;
}
