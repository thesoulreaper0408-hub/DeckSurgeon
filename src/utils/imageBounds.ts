import {
  computePngScanlineLayout,
  validatePngIdatStream,
} from './pngInflate.ts';

export const MAX_DECODED_IMAGE_PIXELS = 50_000_000;
export const MAX_DECODED_IMAGE_DIMENSION = 12_000;

export interface ParsedImageDimensions {
  width: number;
  height: number;
  format: 'png' | 'jpeg' | 'webp';
}

/**
 * Parses PNG, JPEG, or WebP dimensions directly from file header bytes BEFORE
 * passing the blob to browser image decoders so decompression bombs are rejected cheaply.
 */
export function parseImageHeaderDimensions(
  bytes: Uint8Array
): ParsedImageDimensions | null {
  if (bytes.length < 12) return null;

  // PNG: 8-byte signature + IHDR chunk (length 13 at 8..11, "IHDR" at 12..15, width at 16..19, height at 20..23)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ihdrLen = view.getUint32(8, false);
    const isIhdr =
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52;
    if (ihdrLen !== 13 || !isIhdr) return null;
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) {
      return { width, height, format: 'png' };
    }
    return null;
  }

  // WebP: RIFF....WEBP + VP8X / VP8  / VP8L
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const c0 = bytes[12];
    const c1 = bytes[13];
    const c2 = bytes[14];
    const c3 = bytes[15];
    // VP8X
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (width > 0 && height > 0) return { width, height, format: 'webp' };
    }
    // VP8  (lossy)
    if (
      c0 === 0x56 &&
      c1 === 0x50 &&
      c2 === 0x38 &&
      c3 === 0x20 &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      if (width > 0 && height > 0) return { width, height, format: 'webp' };
    }
    // VP8L (lossless)
    if (
      c0 === 0x56 &&
      c1 === 0x50 &&
      c2 === 0x38 &&
      c3 === 0x4c &&
      bytes[20] === 0x2f
    ) {
      const bits =
        bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height, format: 'webp' };
    }
    return null;
  }

  // JPEG: 0xFF 0xD8 followed by marker segments until SOF0..SOF15 (excluding DHT/JPG/DAC)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset++;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= bytes.length) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        if (width > 0 && height > 0) {
          return { width, height, format: 'jpeg' };
        }
        return null;
      }
      offset += segLen;
    }
  }

  return null;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  const end = start + length;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isValidPngColorAndBitDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0: // Grayscale
      return (
        bitDepth === 1 ||
        bitDepth === 2 ||
        bitDepth === 4 ||
        bitDepth === 8 ||
        bitDepth === 16
      );
    case 2: // Truecolor RGB
    case 4: // Grayscale + Alpha
    case 6: // Truecolor + Alpha
      return bitDepth === 8 || bitDepth === 16;
    case 3: // Indexed-color (requires PLTE)
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8;
    default:
      return false;
  }
}

export interface RasterValidationDetailedResult {
  dims: ParsedImageDimensions | null;
  deferredLargePng: boolean;
  uncompressedScanlineBytes?: number;
}

/**
 * Validates decoded binary bytes and returns exact metadata including whether a PNG's
 * uncompressed scanline payload exceeded the synchronous 64 MiB inflate budget (e.g. 16-bit RGBA)
 * and therefore requires asynchronous streaming verification via `validateLargePngStreamAsync`.
 */
export function validateRasterBinaryPayloadDetailed(
  bytes: Uint8Array,
  expectedFormat: 'png' | 'jpeg' | 'webp',
  totalByteLength = bytes.length
): RasterValidationDetailedResult {
  const dims = parseImageHeaderDimensions(bytes);
  if (!dims || dims.format !== expectedFormat) {
    return { dims: null, deferredLargePng: false };
  }

  if (
    dims.width > MAX_DECODED_IMAGE_DIMENSION ||
    dims.height > MAX_DECODED_IMAGE_DIMENSION ||
    dims.width * dims.height > MAX_DECODED_IMAGE_PIXELS
  ) {
    return { dims: null, deferredLargePng: false };
  }

  if (expectedFormat === 'png') {
    // Must contain at least signature (8) + IHDR (25) + IDAT (>=18) + IEND (12) = 63 bytes
    if (totalByteLength < 63 || bytes.length < 45) {
      return { dims: null, deferredLargePng: false };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Strictly validate PNG IHDR fields (bytes 16..28) per ISO/IEC 15948
    const bitDepth = bytes[24];
    const colorType = bytes[25];
    const compressionMethod = bytes[26];
    const filterMethod = bytes[27];
    const interlaceMethod = bytes[28];
    if (
      !isValidPngColorAndBitDepth(colorType, bitDepth) ||
      compressionMethod !== 0 ||
      filterMethod !== 0 ||
      (interlaceMethod !== 0 && interlaceMethod !== 1)
    ) {
      return { dims: null, deferredLargePng: false };
    }

    const layout = computePngScanlineLayout(
      dims.width,
      dims.height,
      bitDepth,
      colorType,
      interlaceMethod
    );
    if (!layout) {
      return { dims: null, deferredLargePng: false };
    }

    let offset = 8;
    let sawIhdr = false;
    let sawPlte = false;
    let sawIdat = false;
    let idatSequenceEnded = false;
    let sawIend = false;
    let idatTotalPayloadLen = 0;
    const idatHeaderBytes: number[] = [];
    const idatSlices: Uint8Array[] = [];
    const isFullBuffer = bytes.length >= totalByteLength;

    while (offset + 12 <= bytes.length) {
      const chunkLen = view.getUint32(offset, false);
      const t0 = bytes[offset + 4];
      const t1 = bytes[offset + 5];
      const t2 = bytes[offset + 6];
      const t3 = bytes[offset + 7];
      // PNG chunk types must be 4 ASCII letters
      const validType =
        ((t0 >= 65 && t0 <= 90) || (t0 >= 97 && t0 <= 122)) &&
        ((t1 >= 65 && t1 <= 90) || (t1 >= 97 && t1 <= 122)) &&
        ((t2 >= 65 && t2 <= 90) || (t2 >= 97 && t2 <= 122)) &&
        ((t3 >= 65 && t3 <= 90) || (t3 >= 97 && t3 <= 122));
      if (!validType) return { dims: null, deferredLargePng: false };

      const chunkType = String.fromCharCode(t0, t1, t2, t3);
      const dataStart = offset + 8;
      const nextOffset = offset + 12 + chunkLen;
      if (nextOffset <= offset) return { dims: null, deferredLargePng: false };

      // First chunk MUST be IHDR
      if (offset === 8 && chunkType !== 'IHDR') return { dims: null, deferredLargePng: false };

      const chunkComplete = nextOffset <= bytes.length;
      if (chunkComplete) {
        const expectedCrc = view.getUint32(dataStart + chunkLen, false);
        const actualCrc = computeCrc32(bytes, offset + 4, 4 + chunkLen);
        if (actualCrc !== expectedCrc) {
          return { dims: null, deferredLargePng: false };
        }
      }

      if (chunkType === 'IHDR') {
        if (sawIhdr || chunkLen !== 13 || !chunkComplete) {
          return { dims: null, deferredLargePng: false };
        }
        sawIhdr = true;
      } else if (chunkType === 'PLTE') {
        if (sawIdat || chunkLen === 0 || chunkLen % 3 !== 0 || chunkLen > 768) {
          return { dims: null, deferredLargePng: false };
        }
        sawPlte = true;
      } else if (chunkType === 'IDAT') {
        // Per ISO/IEC 15948, all IDAT chunks must appear consecutively
        if (idatSequenceEnded) return { dims: null, deferredLargePng: false };
        if (chunkLen > 0) {
          sawIdat = true;
          idatTotalPayloadLen += chunkLen;
          const avail = Math.min(chunkLen, bytes.length - dataStart);
          for (let i = 0; i < avail && idatHeaderBytes.length < 2; i++) {
            idatHeaderBytes.push(bytes[dataStart + i]);
          }
          if (isFullBuffer && chunkComplete) {
            idatSlices.push(bytes.subarray(dataStart, dataStart + chunkLen));
          }
        }
        if (!chunkComplete) {
          if (isFullBuffer) return { dims: null, deferredLargePng: false };
          break;
        }
      } else if (chunkType === 'IEND') {
        if (chunkLen !== 0 || !chunkComplete) return { dims: null, deferredLargePng: false };
        sawIend = true;
        break;
      } else {
        if (sawIdat) {
          idatSequenceEnded = true;
        }
        if (!chunkComplete) {
          if (isFullBuffer) return { dims: null, deferredLargePng: false };
          break;
        }
      }

      offset = nextOffset;
    }

    if (!sawIhdr || !sawIdat) return { dims: null, deferredLargePng: false };
    if (colorType === 3 && !sawPlte) return { dims: null, deferredLargePng: false };
    if (isFullBuffer && (!sawIend || idatTotalPayloadLen < 7)) {
      return { dims: null, deferredLargePng: false };
    }

    // Validate RFC 1950 zlib stream header at start of IDAT stream
    if (idatHeaderBytes.length < 2) return { dims: null, deferredLargePng: false };
    const cmf = idatHeaderBytes[0];
    const flg = idatHeaderBytes[1];
    const cm = cmf & 0x0f;
    const cinfo = (cmf >> 4) & 0x0f;
    const fdict = (flg & 0x20) !== 0;
    if (cm !== 8 || cinfo > 7 || fdict || ((cmf << 8) | flg) % 31 !== 0) {
      return { dims: null, deferredLargePng: false };
    }

    // On full buffers, decompress & verify the entire IDAT zlib/DEFLATE stream,
    // Adler-32 checksum, exact uncompressed scanline byte count, and filter bytes (0..4).
    if (isFullBuffer) {
      let idatStream: Uint8Array;
      if (idatSlices.length === 1) {
        idatStream = idatSlices[0];
      } else {
        idatStream = new Uint8Array(idatTotalPayloadLen);
        let pos = 0;
        for (const slice of idatSlices) {
          idatStream.set(slice, pos);
          pos += slice.length;
        }
      }
      const streamVerdict = validatePngIdatStream(idatStream, {
        width: dims.width,
        height: dims.height,
        bitDepth,
        colorType,
        interlaceMethod,
      });
      if (streamVerdict === 'invalid') {
        return { dims: null, deferredLargePng: false };
      }
      if (streamVerdict === 'exceeds_sync_limit') {
        return {
          dims,
          deferredLargePng: true,
          uncompressedScanlineBytes: layout.totalBytes,
        };
      }
      return {
        dims,
        deferredLargePng: false,
        uncompressedScanlineBytes: layout.totalBytes,
      };
    }

    return {
      dims,
      deferredLargePng: true,
      uncompressedScanlineBytes: layout.totalBytes,
    };
  }

  if (expectedFormat === 'jpeg') {
    // Must contain SOI + valid SOF + SOS (FF DA) scan data (+ EOI on full buffers)
    if (totalByteLength < 64 || bytes.length < 32) {
      return { dims: null, deferredLargePng: false };
    }
    const isFullBuffer = bytes.length >= totalByteLength;
    let offset = 2;
    let sawValidSof = false;
    let sawSos = false;
    while (offset + 4 <= bytes.length) {
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (marker === 0xda) {
        sawSos = offset + 2 < bytes.length;
        break;
      }
      if (marker === 0xd9) break;
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2) return { dims: null, deferredLargePng: false };
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 8 <= bytes.length) {
        const precision = bytes[offset + 2];
        const components = bytes[offset + 7];
        if ((precision === 8 || precision === 12) && (components === 1 || components === 3 || components === 4)) {
          sawValidSof = true;
        }
      }
      offset += segLen;
    }
    if (!sawValidSof || !sawSos) return { dims: null, deferredLargePng: false };
    if (isFullBuffer) {
      // Ensure EOI marker (FF D9) appears before EOF
      let sawEoi = false;
      for (let i = bytes.length - 2; i >= Math.max(2, bytes.length - 64); i--) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
          sawEoi = true;
          break;
        }
      }
      if (!sawEoi) return { dims: null, deferredLargePng: false };
    }
    return { dims, deferredLargePng: false };
  }

  if (expectedFormat === 'webp') {
    if (totalByteLength < 30 || bytes.length < 30) {
      return { dims: null, deferredLargePng: false };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const riffSize = view.getUint32(4, true);
    if (riffSize < 22 || totalByteLength < riffSize + 8) {
      return { dims: null, deferredLargePng: false };
    }
    return { dims, deferredLargePng: false };
  }

  return { dims: null, deferredLargePng: false };
}

/**
 * Validates that decoded binary bytes represent a structurally valid, bounded raster image
 * with real decodable pixel payload (rejecting 8-byte PNG signatures, header-only stubs,
 * invalid PNG IHDR color/bit-depth/compression/filter/interlace fields, corrupted chunk CRCs,
 * invalid zlib IDAT headers, and pixel bombs).
 */
export function validateRasterBinaryPayload(
  bytes: Uint8Array,
  expectedFormat: 'png' | 'jpeg' | 'webp',
  totalByteLength = bytes.length
): ParsedImageDimensions | null {
  return validateRasterBinaryPayloadDetailed(bytes, expectedFormat, totalByteLength).dims;
}

export function validateDecodedPixelBudget(
  width: number,
  height: number,
  fileName: string
): void {
  if (
    width > MAX_DECODED_IMAGE_DIMENSION ||
    height > MAX_DECODED_IMAGE_DIMENSION ||
    width * height > MAX_DECODED_IMAGE_PIXELS
  ) {
    throw new Error(
      `Image "${fileName}" (${width}×${height}) exceeds the safe decoded pixel budget (${MAX_DECODED_IMAGE_DIMENSION}px max edge, 50MP max). Resize before uploading.`
    );
  }
}

/**
 * Streaming async fallback for very large (>64 MiB uncompressed) PNGs in browsers
 * supporting `DecompressionStream('deflate')` so scanline byte counts and filter bytes
 * are still verified without holding huge uncompressed buffers in memory.
 */
export async function validateLargePngStreamAsync(bytes: Uint8Array): Promise<boolean> {
  const dims = parseImageHeaderDimensions(bytes);
  if (!dims || dims.format !== 'png' || bytes.length < 63) return false;
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  const interlaceMethod = bytes[28];
  const layout = computePngScanlineLayout(
    dims.width,
    dims.height,
    bitDepth,
    colorType,
    interlaceMethod
  );
  if (!layout) return false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idatChunks: Uint8Array[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const chunkLen = view.getUint32(offset, false);
    const chunkType = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const nextOffset = offset + 12 + chunkLen;
    if (nextOffset > bytes.length || nextOffset <= offset) return false;
    if (chunkType === 'IDAT' && chunkLen > 0) {
      idatChunks.push(bytes.subarray(dataStart, dataStart + chunkLen));
    } else if (chunkType === 'IEND') {
      break;
    }
    offset = nextOffset;
  }
  if (idatChunks.length === 0) return false;

  if (typeof DecompressionStream !== 'function') {
    // Fail closed when streaming deflate decompression is unavailable rather than
    // silently approving an unverified >64 MiB uncompressed PNG payload.
    return false;
  }

  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    let writeFailed = false;
    const writePromise = (async () => {
      try {
        for (const chunk of idatChunks) {
          // Copy into a standalone ArrayBuffer-backed Uint8Array for strict TS BufferSource compatibility
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          await writer.write(copy);
        }
        await writer.close();
      } catch {
        writeFailed = true;
      }
    })();

    let totalRead = 0;
    let passIdx = 0;
    let rowInPass = 0;
    let byteInRow = 0;
    let filterValid = true;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      for (let i = 0; i < value.length; i++) {
        totalRead++;
        if (totalRead > layout.totalBytes) {
          filterValid = false;
          break;
        }
        const pass = layout.passes[passIdx];
        if (!pass || (byteInRow === 0 && value[i] > 4)) {
          filterValid = false;
          break;
        }
        byteInRow++;
        if (byteInRow === pass.rowBytes) {
          byteInRow = 0;
          rowInPass++;
          if (rowInPass === pass.rows) {
            rowInPass = 0;
            passIdx++;
          }
        }
      }
      if (!filterValid) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }

    await writePromise;
    return filterValid && !writeFailed && totalRead === layout.totalBytes;
  } catch {
    return false;
  }
}
