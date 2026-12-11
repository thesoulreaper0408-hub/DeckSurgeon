#!/usr/bin/env node
/**
 * 1-Command Redacted Live Multimodal Receipt Generator for DECKSURGEON.
 *
 * Usage (requires GEMINI_API_KEY in environment or .env/.env.local):
 *   node scripts/capture-live-receipt.mjs
 *   node scripts/capture-live-receipt.mjs --url http://127.0.0.1:3000
 *
 * Generates two genuinely distinct 640x360 PNG slides rendered via a crisp
 * built-in 5x7 bitmap pixel font containing per-run unpredictable markers
 * embedded EXCLUSIVELY in each slide's pixels (with extractedText: "" and
 * zero marker text in metadata). Verifies slide-specific visual grounding
 * strictly against non-empty `pin.quotedWeakText` per slide so empty quotes,
 * swapped slides, mixed-marker quotes, and generic diagnoses ALWAYS fail.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

// Crisp 5x7 uppercase + digit + punctuation bitmap font (each row is 5 bits MSB-first)
const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  0: [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  1: [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  2: [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  3: [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  4: [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  5: [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  6: [0x0e, 0x10, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  7: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  8: [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  9: [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x01, 0x0e],
  $: [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  ',': [0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
  '>': [0x10, 0x08, 0x04, 0x02, 0x04, 0x08, 0x10],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createCanvas(width, height, bgRgb) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 3] = bgRgb[0];
    pixels[i * 3 + 1] = bgRgb[1];
    pixels[i * 3 + 2] = bgRgb[2];
  }
  return {
    width,
    height,
    pixels,
    fillRect(x, y, w, h, rgb) {
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(width, Math.floor(x + w));
      const y1 = Math.min(height, Math.floor(y + h));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * width + px) * 3;
          pixels[idx] = rgb[0];
          pixels[idx + 1] = rgb[1];
          pixels[idx + 2] = rgb[2];
        }
      }
    },
    drawText(text, startX, startY, scale, rgb) {
      const upper = text.toUpperCase();
      let cursorX = startX;
      for (let c = 0; c < upper.length; c++) {
        const glyph = FONT_5X7[upper[c]] || FONT_5X7[' '];
        for (let row = 0; row < 7; row++) {
          const bits = glyph[row];
          for (let col = 0; col < 5; col++) {
            if ((bits & (1 << (4 - col))) !== 0) {
              this.fillRect(cursorX + col * scale, startY + row * scale, scale, scale, rgb);
            }
          }
        }
        cursorX += 6 * scale;
      }
    },
    toPngDataUrl() {
      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(width, 0);
      ihdr.writeUInt32BE(height, 4);
      ihdr[8] = 8; // bitDepth
      ihdr[9] = 2; // RGB
      ihdr[10] = 0;
      ihdr[11] = 0;
      ihdr[12] = 0;

      const rowSize = 1 + width * 3;
      const raw = Buffer.alloc(rowSize * height);
      for (let y = 0; y < height; y++) {
        raw[y * rowSize] = 0; // None filter
        pixels.copy(raw, y * rowSize + 1, y * width * 3, (y + 1) * width * 3);
      }
      const idat = zlib.deflateSync(raw);
      const png = Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
      ]);
      return `data:image/png;base64,${png.toString('base64')}`;
    },
  };
}

/**
 * Generates fresh, unpredictable slide-exclusive pixel markers per run.
 * Neither marker appears anywhere in request metadata (`assetTitle`, `targetIcp`, etc.)
 * or in the opposing slide.
 */
export function generateRunMarkers() {
  const slide1Code = String(crypto.randomInt(1000, 9999));
  let slide2Code = String(crypto.randomInt(1000, 9999));
  while (slide2Code === slide1Code) {
    slide2Code = String(crypto.randomInt(1000, 9999));
  }
  return {
    slide1Code,
    slide2Code,
    slide1Brand: `KESTREL-${slide1Code}`,
    slide1Price: `$48,${slide1Code.slice(0, 3)}/YR`,
    slide2Brand: `ORBIT-${slide2Code}`,
    slide2Tam: `$6.${slide2Code.slice(0, 2)}T TAM`,
    slide2Ask: `$4.${slide2Code.slice(2)}M ASK`,
  };
}

export function buildSlide1HeroPng(markers) {
  const c = createCanvas(640, 360, [248, 250, 252]);
  c.fillRect(0, 0, 640, 62, [15, 23, 42]);
  c.drawText(markers.slide1Brand, 28, 20, 3, [248, 250, 252]);
  c.drawText(markers.slide1Price, 390, 20, 3, [56, 189, 248]);

  c.drawText(`${markers.slide1Brand} PLATFORM`, 28, 92, 3, [15, 23, 42]);
  c.drawText(`PRICED AT ${markers.slide1Price}`, 28, 128, 3, [15, 23, 42]);

  c.fillRect(28, 174, 584, 50, [254, 242, 242]);
  c.fillRect(28, 174, 6, 50, [220, 38, 38]);
  c.drawText(`37X FASTER CLAIMS - NO CASE STUDY`, 44, 192, 2, [153, 27, 27]);

  c.fillRect(28, 256, 280, 56, [109, 40, 217]);
  c.drawText('SEND REQUEST', 54, 276, 2, [255, 255, 255]);

  return c.toPngDataUrl();
}

export function buildSlide2MarketAskPng(markers) {
  const c = createCanvas(640, 360, [15, 23, 42]);
  c.fillRect(0, 0, 640, 64, [30, 41, 59]);
  c.drawText(`${markers.slide2Brand} MARKET SLIDE`, 28, 24, 2, [251, 191, 36]);

  c.fillRect(28, 92, 584, 72, [30, 41, 59]);
  c.drawText(`${markers.slide2Brand}: ${markers.slide2Tam}`, 40, 116, 3, [248, 250, 252]);

  c.fillRect(28, 184, 584, 54, [69, 10, 10]);
  c.drawText(`${markers.slide2Ask} - ZERO MILESTONES`, 44, 204, 2, [254, 202, 202]);

  c.fillRect(28, 256, 584, 76, [17, 24, 39]);
  c.fillRect(52, 308, 40, 12, [100, 116, 139]);
  c.fillRect(520, 266, 56, 54, [16, 185, 129]);
  c.drawText(`2026: $0 -> 2028: $712M`, 112, 286, 2, [167, 243, 208]);

  return c.toPngDataUrl();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strict slide-specific visual grounding verifier:
 * - Matches ONLY non-empty `pin.quotedWeakText` per slide (NEVER `diagnosis`, `surgicalFix`, or `title`).
 * - Slide 0's `quotedWeakText` MUST quote Slide 1's unique pixel marker (`KESTREL-<code1>` or `$48,<3digits>`).
 * - Slide 1's `quotedWeakText` MUST quote Slide 2's unique pixel marker (`ORBIT-<code2>` or `$6.<2digits>T` or `$4.<2digits>M`).
 * - Rejects cross-slide contamination (any slide quoting the other slide's unique marker).
 * - Empty `quotedWeakText`, generic boilerplate advice, mixed-marker quotes, or swapped slides MUST fail.
 */
export function verifyMultimodalReceiptEvidence(report, markers) {
  const pins = Array.isArray(report?.pins) ? report.pins : [];

  const slide0Quotes = pins
    .filter((p) => p && p.slideIndex === 0 && typeof p.quotedWeakText === 'string')
    .map((p) => p.quotedWeakText.trim())
    .filter((q) => q.length > 0);

  const slide1Quotes = pins
    .filter((p) => p && p.slideIndex === 1 && typeof p.quotedWeakText === 'string')
    .map((p) => p.quotedWeakText.trim())
    .filter((q) => q.length > 0);

  const c1 = escapeRegExp(markers.slide1Code);
  const c1Prefix = escapeRegExp(markers.slide1Code.slice(0, 3));
  const c2 = escapeRegExp(markers.slide2Code);
  const c2Hi = escapeRegExp(markers.slide2Code.slice(0, 2));
  const c2Lo = escapeRegExp(markers.slide2Code.slice(2));

  const slide1StrictRegex = new RegExp(`kestrel[\\s-]*${c1}|48,?${c1Prefix}`, 'i');
  const slide2StrictRegex = new RegExp(
    `orbit[\\s-]*${c2}|6\\.${c2Hi}\\s*t(?:rillion)?|4\\.${c2Lo}\\s*m`,
    'i'
  );

  const slide0Text = slide0Quotes.join(' | ');
  const slide1Text = slide1Quotes.join(' | ');

  const slide1EvidenceMatched = slide0Quotes.length > 0 && slide1StrictRegex.test(slide0Text);
  const slide2EvidenceMatched = slide1Quotes.length > 0 && slide2StrictRegex.test(slide1Text);
  const crossSlideContamination =
    slide2StrictRegex.test(slide0Text) || slide1StrictRegex.test(slide1Text);

  const passed = slide1EvidenceMatched && slide2EvidenceMatched && !crossSlideContamination;

  return {
    passed,
    slide1EvidenceMatched,
    slide2EvidenceMatched,
    crossSlideContamination,
    slide0NonEmptyQuoteCount: slide0Quotes.length,
    slide1NonEmptyQuoteCount: slide1Quotes.length,
  };
}

function parseArgs(argv) {
  let externalUrl = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      externalUrl = argv[i + 1].replace(/\/+$/, '');
      i++;
    } else if (arg.startsWith('--url=')) {
      externalUrl = arg.slice('--url='.length).replace(/\/+$/, '');
    }
  }
  return { externalUrl };
}

async function waitForHealth(baseUrl, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not respond on ${baseUrl}/api/health within ${timeoutMs}ms`);
}

function collectShippedFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectShippedFiles(full, acc);
    } else if (entry.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

function computeFullRepoRevisionDigest() {
  const rootFiles = [
    'server.ts',
    'package.json',
    'index.html',
    'vite.config.ts',
    'tsconfig.json',
    'scripts/capture-live-receipt.mjs',
  ];
  const srcFiles = collectShippedFiles(path.resolve('src')).map((full) =>
    path.relative(process.cwd(), full).replace(/\\/g, '/')
  );
  const allFiles = Array.from(new Set([...rootFiles, ...srcFiles])).sort();
  const hash = crypto.createHash('sha256');
  let hashedCount = 0;
  for (const rel of allFiles) {
    const full = path.resolve(rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      hash.update(rel);
      hash.update('\0');
      hash.update(fs.readFileSync(full));
      hash.update('\0');
      hashedCount++;
    }
  }
  return {
    digest: hash.digest('hex'),
    fileCount: hashedCount,
  };
}

async function main() {
  const { externalUrl } = parseArgs(process.argv.slice(2));
  const PORT = Number(process.env.RECEIPT_PORT) || 3199;
  const BASE_URL = externalUrl || `http://127.0.0.1:${PORT}`;

  let serverProc = null;
  let serverStderr = '';
  if (!externalUrl) {
    serverProc = spawn(process.execPath, ['server.ts'], {
      env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
  }

  try {
    const health = await waitForHealth(BASE_URL);
    const markers = generateRunMarkers();
    const slide0Img = buildSlide1HeroPng(markers);
    const slide1Img = buildSlide2MarketAskPng(markers);
    const rev = computeFullRepoRevisionDigest();

    const slide0Sha = crypto.createHash('sha256').update(slide0Img).digest('hex').slice(0, 16);
    const slide1Sha = crypto.createHash('sha256').update(slide1Img).digest('hex').slice(0, 16);
    if (slide0Sha === slide1Sha) {
      throw new Error('Fixture PNGs must be visually distinct.');
    }

    // Send extractedText: "" on BOTH slides and zero marker hints in metadata
    // so Gemini MUST read the actual rendered PNG pixels on BOTH slides.
    const payload = {
      assetTitle: 'Image-Only Multimodal Deck Fixture',
      assetType: 'pitch_deck',
      targetIcp: 'Enterprise Institutional Buyers & Finance Leaders',
      primaryGoal: 'raise_capital',
      analysisDepth: 'standard',
      parentAuditId: null,
      slides: [
        {
          index: 0,
          label: 'Slide 01',
          imageDataUrl: slide0Img,
          naturalWidth: 640,
          naturalHeight: 360,
          extractedText: '',
        },
        {
          index: 1,
          label: 'Slide 02',
          imageDataUrl: slide1Img,
          naturalWidth: 640,
          naturalHeight: 360,
          extractedText: '',
        },
      ],
    };

    const startedAt = Date.now();
    const res = await fetch(`${BASE_URL}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.DECKSURGEON_RECEIPT_PASS ? { Authorization: 'Bearer ' + process.env.DECKSURGEON_RECEIPT_PASS } : {}) },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    const elapsedMs = Date.now() - startedAt;

    if (!res.ok || !body?.report) {
      console.error(
        JSON.stringify(
          {
            status: 'NEEDS_OPERATOR_LIVE_RECEIPT',
            httpStatus: res.status,
            error: body?.error ?? 'Live audit request did not succeed.',
            serverModel: health.model,
            revisionDigest: rev.digest,
            hashedFileCount: rev.fileCount,
            fixtureHashes: { slide0: slide0Sha, slide1: slide1Sha },
            extractedTextLengths: [0, 0],
          },
          null,
          2
        )
      );
      process.exitCode = 1;
    } else {
      const report = body.report;
      const grounding = verifyMultimodalReceiptEvidence(report, markers);

      const receipt = {
        status: grounding.passed
          ? 'LIVE_MULTIMODAL_VERIFIED'
          : 'MULTIMODAL_EVIDENCE_MISMATCH',
        timestamp: new Date().toISOString(),
        revisionDigest: rev.digest,
        hashedFileCount: rev.fileCount,
        nodeVersion: process.version,
        modelId: health.model,
        elapsedMs,
        input: {
          slideCount: payload.slides.length,
          dimensions: [
            [640, 360],
            [640, 360],
          ],
          extractedTextLengths: payload.slides.map((s) => s.extractedText.length),
          fixtureHashes: { slide0: slide0Sha, slide1: slide1Sha },
          expectedPixelMarkers: {
            slide0: [markers.slide1Brand, markers.slide1Price],
            slide1: [markers.slide2Brand, markers.slide2Tam, markers.slide2Ask],
          },
          mimeTypes: payload.slides.map(() => 'image/png'),
        },
        visualGroundingAssertions: grounding,
        scores: {
          compositeScore: report.compositeScore,
          verdictBand: report.verdictBand,
          cfo: report.personas.cfo.score,
          visitor: report.personas.visitor.score,
          copywriter: report.personas.copywriter.score,
        },
        counts: {
          pins: report.pins.length,
          rewrites: report.rewrites.length,
          objections: report.objections.length,
        },
        sampleFindings: [
          ...report.pins.filter((p) => p.slideIndex === 0).slice(0, 2),
          ...report.pins.filter((p) => p.slideIndex === 1).slice(0, 2),
        ].map((p) => ({
          id: p.id,
          slideIndex: p.slideIndex,
          persona: p.persona,
          severity: p.severity,
          title: p.title,
          quotedWeakText: p.quotedWeakText,
        })),
      };

      console.log(JSON.stringify(receipt, null, 2));
      if (!grounding.passed) {
        process.exitCode = 1;
      }
    }
  } catch (err) {
    console.error(
      JSON.stringify(
        {
          status: 'RECEIPT_RUNNER_ERROR',
          error: err instanceof Error ? err.message : String(err),
          serverStderr: serverStderr.slice(0, 500),
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  } finally {
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  void main();
}
