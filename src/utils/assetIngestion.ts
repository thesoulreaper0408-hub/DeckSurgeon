import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AssetSlide } from '../types/audit';
import { countWords } from './forensicLogic';


export const MAX_PDF_PAGES = 20;
export const MAX_PDF_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_SCREENSHOTS = 12;
export const MAX_IMAGE_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_IMAGE_LONG_EDGE = 1600;
export const IMAGE_JPEG_QUALITY = 0.82;
import {
  MAX_DECODED_IMAGE_DIMENSION,
  MAX_DECODED_IMAGE_PIXELS,
  parseImageHeaderDimensions,
  validateDecodedPixelBudget,
  validateLargePngStreamAsync,
  validateRasterBinaryPayloadDetailed,
  type ParsedImageDimensions,
} from './imageBounds';

export {
  MAX_DECODED_IMAGE_DIMENSION,
  MAX_DECODED_IMAGE_PIXELS,
  parseImageHeaderDimensions,
  validateDecodedPixelBudget,
  type ParsedImageDimensions,
};

export interface PdfIngestionResult {
  slides: AssetSlide[];
  totalPages: number;
  truncated: boolean;
  scannedSlideCount: number;
}

export function isSupportedImageFile(file: File): boolean {
  if (/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) return true;
  if (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name)) return true;
  return false;
}

export async function ingestPdfFile(
  file: File,
  onProgress?: (current: number, total: number) => void,
  signal?: AbortSignal
): Promise<PdfIngestionResult> {
  if (file.size === 0) {
    throw new Error(
      'Unable to parse PDF: file is empty (0 bytes). Select a valid PDF or upload screenshots instead.'
    );
  }
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw new Error(
      'PDF exceeds the 25MB size cap. Compress your deck or upload up to 12 screenshots instead.'
    );
  }

  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('PDF rendering cancelled.', 'AbortError');
    }
  };

  throwIfAborted();
  const [buffer, pdfjsLib] = await Promise.all([file.arrayBuffer(), import('pdfjs-dist')]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  throwIfAborted();

  let loadingTask: PDFDocumentLoadingTask | null = null;
  let pdfDoc: PDFDocumentProxy | null = null;
  let activeRenderTask: RenderTask | null = null;

  const onAbort = () => {
    try {
      activeRenderTask?.cancel();
    } catch {
      // ignore cancel race
    }
    try {
      void loadingTask?.destroy();
    } catch {
      // ignore destroy race
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    try {
      loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
      pdfDoc = await loadingTask.promise;
    } catch (err) {
      throwIfAborted();
      const msg = err instanceof Error ? err.message : String(err);
      if (/password/i.test(msg)) {
        throw new Error(
          'Unable to parse PDF: file is password-protected or encrypted. Export an unlocked PDF or upload page screenshots instead.'
        );
      }
      throw new Error(
        'Unable to parse PDF: file is corrupted or unreadable. Export a clean PDF or upload page screenshots instead.'
      );
    }

    throwIfAborted();
    const totalPages = pdfDoc.numPages;
    if (totalPages === 0) {
      throw new Error('Unable to parse PDF: document contains zero pages.');
    }

    const pagesToRender = Math.min(totalPages, MAX_PDF_PAGES);
    const truncated = totalPages > MAX_PDF_PAGES;
    const slides: AssetSlide[] = [];
    let scannedSlideCount = 0;

    // Render sequentially to avoid browser canvas OOM on large 20-slide decks
    for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
      throwIfAborted();
      onProgress?.(pageNum, pagesToRender);
      const page = await pdfDoc.getPage(pageNum);

      const canvas = document.createElement('canvas');
      try {
        throwIfAborted();
        const baseViewport = page.getViewport({ scale: 1 });
        const longEdge = Math.max(baseViewport.width, baseViewport.height);
        const scale = longEdge > 0 ? Math.min(2, 1440 / longEdge) : 1.4;
        const viewport = page.getViewport({ scale });

        const targetW = Math.max(1, Math.round(viewport.width));
        const targetH = Math.max(1, Math.round(viewport.height));
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Browser canvas context unavailable for PDF rendering.');
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);

        activeRenderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await activeRenderTask.promise;
        activeRenderTask = null;
        throwIfAborted();

        const imageDataUrl = canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY);

        let extractedText = '';
        try {
          const textContent = await page.getTextContent();
          extractedText = textContent.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        } catch {
          extractedText = '';
        }

        if (extractedText.length === 0) {
          scannedSlideCount++;
        }

        slides.push({
          index: pageNum - 1,
          label: `Slide ${String(pageNum).padStart(2, '0')}`,
          imageDataUrl,
          naturalWidth: targetW,
          naturalHeight: targetH,
          extractedText,
          wordCount: countWords(extractedText),
        });
      } finally {
        activeRenderTask = null;
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    return { slides, totalPages, truncated, scannedSlideCount };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      await pdfDoc?.cleanup();
    } catch {
      // ignore cleanup error
    }
    try {
      await loadingTask?.destroy();
    } catch {
      // ignore cleanup error
    }
  }
}

export async function compressImageFileToSlide(
  file: File,
  index: number,
  defaultLabel?: string
): Promise<AssetSlide> {
  if (!isSupportedImageFile(file)) {
    throw new Error(
      `Unsupported file "${file.name}". Only PNG, JPG, and WebP screenshots are supported.`
    );
  }
  if (file.size === 0) {
    throw new Error(`Image "${file.name}" is empty (0 bytes).`);
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error(
      `Image "${file.name}" exceeds the 40MB cap. Please use a smaller export.`
    );
  }

  // Pre-decode header inspection: enforce decoded pixel budget BEFORE browser raster decode.
  // Read up to 256KiB first; if a JPEG has large EXIF/ICC metadata before SOF, scan the full buffer.
  const initialSliceBytes = Math.min(file.size, 262_144);
  let headerBuf = await file.slice(0, initialSliceBytes).arrayBuffer();
  let headerDims = parseImageHeaderDimensions(new Uint8Array(headerBuf));
  if (!headerDims && file.size > initialSliceBytes && file.size <= MAX_IMAGE_FILE_BYTES) {
    headerBuf = await file.arrayBuffer();
    headerDims = parseImageHeaderDimensions(new Uint8Array(headerBuf));
  }
  if (!headerDims) {
    throw new Error(
      `Image "${file.name}" has an unreadable or unsupported PNG/JPEG/WebP header. Re-export as standard PNG, JPG, or WebP.`
    );
  }
  validateDecodedPixelBudget(headerDims.width, headerDims.height, file.name);

  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || 1280;
    const natH = img.naturalHeight || 800;
    validateDecodedPixelBudget(natW, natH, file.name);

    const longEdge = Math.max(natW, natH);
    const ratio = longEdge > MAX_IMAGE_LONG_EDGE ? MAX_IMAGE_LONG_EDGE / longEdge : 1;
    const targetW = Math.max(1, Math.round(natW * ratio));
    const targetH = Math.max(1, Math.round(natH * ratio));

    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas unavailable for image compression.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Re-encode to crisp JPEG to compress 15MB+ retina PNGs to ~180-350KB
    const imageDataUrl = canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY);

    const presetLabels = ['Hero Section', 'Feature Wall', 'Social Proof', 'Pricing', 'FAQ'];
    const label =
      defaultLabel ??
      presetLabels[index] ??
      `Section ${String(index + 1).padStart(2, '0')}`;

    return {
      index,
      label,
      imageDataUrl,
      naturalWidth: targetW,
      naturalHeight: targetH,
      extractedText: '',
      wordCount: 0,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Verifies in the browser that a raster data URL genuinely decodes to non-zero,
 * pixel-budget-safe dimensions before committing an imported snapshot or backup to Vault.
 */
export async function verifyRasterDataUrlDecodable(
  dataUrl: string,
  slideNumber: number,
  reportLabel?: string
): Promise<void> {
  const contextLabel = reportLabel
    ? `${reportLabel}, Slide ${slideNumber}`
    : `Slide ${slideNumber}`;

  // First enforce full binary container + compressed PNG DEFLATE scanline integrity
  // so browsers cannot silently accept truncated/corrupt IDAT payloads as blank pixels.
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error(
      `Import blocked: ${contextLabel} contains an unsupported or malformed raster image.`
    );
  }
  const fmtRaw = match[1].toLowerCase();
  const expectedFormat: 'png' | 'jpeg' | 'webp' =
    fmtRaw === 'jpg' ? 'jpeg' : (fmtRaw as 'png' | 'jpeg' | 'webp');
  try {
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const detailed = validateRasterBinaryPayloadDetailed(bytes, expectedFormat, bytes.length);
    if (!detailed.dims) {
      throw new Error(
        `Import blocked: ${contextLabel} contains a corrupted or undecodable raster image.`
      );
    }
    // Whenever synchronous PNG inflate deferred due to >64 MiB actual scanline bytes
    // (including 16-bit RGBA or Adam7), stream-verify exact scanlines and filter bytes.
    if (detailed.deferredLargePng) {
      const ok = await validateLargePngStreamAsync(bytes);
      if (!ok) {
        throw new Error(
          `Import blocked: ${contextLabel} contains a corrupted or unverifiable large PNG compressed pixel stream.`
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Import blocked:')) {
      throw err;
    }
    throw new Error(
      `Import blocked: ${contextLabel} contains a corrupted or undecodable raster image.`
    );
  }

  if (typeof Image === 'undefined') return;

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          `Import blocked: ${contextLabel} image timed out during raster decode validation.`
        )
      );
    }, 8_000);

    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };

    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        done(
          new Error(
            `Import blocked: ${contextLabel} contains a corrupted or undecodable raster image.`
          )
        );
        return;
      }
      try {
        validateDecodedPixelBudget(img.naturalWidth, img.naturalHeight, contextLabel);
        done();
      } catch (err) {
        done(err instanceof Error ? err : new Error(String(err)));
      }
    };

    img.onerror = () => {
      done(
        new Error(
          `Import blocked: ${contextLabel} contains a corrupted or undecodable raster image.`
        )
      );
    };

    img.src = dataUrl;
  });
}

export async function verifyImportedReportsDecodable(
  reports: Array<{ assetTitle: string; slides: AssetSlide[] }>
): Promise<void> {
  const multi = reports.length > 1;
  for (let rIdx = 0; rIdx < reports.length; rIdx++) {
    const report = reports[rIdx];
    const reportLabel = multi ? `Backup report #${rIdx + 1} ("${report.assetTitle}")` : undefined;
    for (let sIdx = 0; sIdx < report.slides.length; sIdx++) {
      const slide = report.slides[sIdx];
      if (slide.imageDataUrl) {
        await verifyRasterDataUrlDecodable(slide.imageDataUrl, sIdx + 1, reportLabel);
      }
    }
  }
}

