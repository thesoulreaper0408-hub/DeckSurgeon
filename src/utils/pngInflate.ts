/**
 * Pure TypeScript, zero-dependency RFC 1950 (zlib + Adler-32) and RFC 1951 (DEFLATE)
 * bounded decompressor & PNG scanline stream validator.
 *
 * Works identically in Node.js (without native modules) and browser runtimes, catching
 * truncated/corrupted IDAT payloads, invalid stored-block lengths, broken Huffman tables,
 * Adler-32 mismatches, wrong uncompressed scanline lengths, and invalid PNG filter bytes
 * while preserving 100% of legitimate transparent (alpha=0) PNG artwork.
 */

export const MAX_SYNC_PNG_SCANLINE_BYTES = 64 * 1024 * 1024; // 64 MiB uncompressed ceiling

const LENGTH_BASE = new Uint16Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
]);
const LENGTH_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
]);

const DIST_BASE = new Uint16Array([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
]);
const DIST_EXTRA = new Uint8Array([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
]);

const CODE_LENGTH_ORDER = new Uint8Array([
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
]);

interface HuffmanTable {
  counts: Int32Array;
  symbols: Uint16Array;
  maxBits: number;
}

function buildHuffmanTable(lengths: Uint8Array, numSymbols: number): HuffmanTable | null {
  const counts = new Int32Array(16);
  let maxBits = 0;
  for (let i = 0; i < numSymbols; i++) {
    const len = lengths[i];
    if (len > 15) return null;
    if (len > 0) {
      counts[len]++;
      if (len > maxBits) maxBits = len;
    }
  }
  if (maxBits === 0) {
    // Empty alphabet (e.g. distance tree with zero symbols used)
    return { counts, symbols: new Uint16Array(0), maxBits: 0 };
  }

  // Verify tree is not oversubscribed
  let left = 1;
  for (let len = 1; len <= 15; len++) {
    left <<= 1;
    left -= counts[len];
    if (left < 0) return null;
  }

  const offsets = new Int32Array(16);
  let total = 0;
  for (let len = 1; len <= 15; len++) {
    offsets[len] = total;
    total += counts[len];
  }

  const symbols = new Uint16Array(total);
  for (let sym = 0; sym < numSymbols; sym++) {
    const len = lengths[sym];
    if (len > 0) {
      symbols[offsets[len]++] = sym;
    }
  }

  return { counts, symbols, maxBits };
}

const FIXED_LIT_LEN_TABLE: HuffmanTable = (() => {
  const lengths = new Uint8Array(288);
  for (let i = 0; i <= 143; i++) lengths[i] = 8;
  for (let i = 144; i <= 255; i++) lengths[i] = 9;
  for (let i = 256; i <= 279; i++) lengths[i] = 7;
  for (let i = 280; i <= 287; i++) lengths[i] = 8;
  return buildHuffmanTable(lengths, 288)!;
})();

const FIXED_DIST_TABLE: HuffmanTable = (() => {
  const lengths = new Uint8Array(32);
  lengths.fill(5);
  return buildHuffmanTable(lengths, 32)!;
})();

class BitReader {
  private readonly buf: Uint8Array;
  private bytePos: number;
  private readonly endPos: number;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(buf: Uint8Array, startPos: number, endPos: number) {
    this.buf = buf;
    this.bytePos = startPos;
    this.endPos = endPos;
  }

  readBits(n: number): number {
    if (n === 0) return 0;
    while (this.bitCount < n) {
      if (this.bytePos >= this.endPos) return -1;
      this.bitBuf |= this.buf[this.bytePos++] << this.bitCount;
      this.bitCount += 8;
    }
    const val = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return val;
  }

  decodeSymbol(table: HuffmanTable): number {
    if (table.maxBits === 0) return -1;
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      const bit = this.readBits(1);
      if (bit < 0) return -1;
      code |= bit;
      const count = table.counts[len];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  }

  alignToByte(): void {
    const discard = this.bitCount & 7;
    if (discard > 0) {
      this.bitBuf >>>= discard;
      this.bitCount -= discard;
    }
  }

  readAlignedByte(): number {
    if (this.bitCount >= 8) {
      const b = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCount -= 8;
      return b;
    }
    if (this.bytePos >= this.endPos) return -1;
    return this.buf[this.bytePos++];
  }

  readAlignedUint16LE(): number {
    const lo = this.readAlignedByte();
    const hi = this.readAlignedByte();
    if (lo < 0 || hi < 0) return -1;
    return lo | (hi << 8);
  }

  remainingAlignedBytes(): number {
    return (this.endPos - this.bytePos) + (this.bitCount >> 3);
  }
}

function computeAdler32(data: Uint8Array, length: number): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  let i = 0;
  while (i < length) {
    // Process up to 5552 bytes before modulo to avoid 32-bit overflow
    const end = Math.min(length, i + 5552);
    while (i < end) {
      s1 += data[i++];
      s2 += s1;
    }
    s1 %= MOD;
    s2 %= MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

/**
 * Inflates an RFC 1950 zlib stream into an exact expected byte length and validates
 * DEFLATE framing, stored block LEN/NLEN complements, Huffman codes, and Adler-32 checksum.
 * Returns the inflated Uint8Array on strict success, or null on any corruption/mismatch.
 */
export function inflateZlibExact(
  zlibBytes: Uint8Array,
  expectedOutputBytes: number
): Uint8Array | null {
  // Minimum valid zlib stream: 2-byte header + >=1 DEFLATE byte + 4-byte Adler-32
  if (zlibBytes.length < 7) return null;
  if (expectedOutputBytes < 0 || expectedOutputBytes > MAX_SYNC_PNG_SCANLINE_BYTES) {
    return null;
  }

  const cmf = zlibBytes[0];
  const flg = zlibBytes[1];
  const cm = cmf & 0x0f;
  const cinfo = (cmf >> 4) & 0x0f;
  const fdict = (flg & 0x20) !== 0;
  if (cm !== 8 || cinfo > 7 || fdict || ((cmf << 8) | flg) % 31 !== 0) {
    return null;
  }

  const deflateEnd = zlibBytes.length - 4;
  const reader = new BitReader(zlibBytes, 2, deflateEnd);
  const out = new Uint8Array(expectedOutputBytes);
  let outPos = 0;

  let bfinal = 0;
  while (bfinal === 0) {
    bfinal = reader.readBits(1);
    const btype = reader.readBits(2);
    if (bfinal < 0 || btype < 0) return null;

    if (btype === 0) {
      // Uncompressed / stored block (RFC 1951 section 3.2.4)
      reader.alignToByte();
      const len = reader.readAlignedUint16LE();
      const nlen = reader.readAlignedUint16LE();
      if (len < 0 || nlen < 0) return null;
      if ((len ^ nlen) !== 0xffff) return null;
      if (outPos + len > expectedOutputBytes) return null;
      for (let i = 0; i < len; i++) {
        const b = reader.readAlignedByte();
        if (b < 0) return null;
        out[outPos++] = b;
      }
    } else if (btype === 1 || btype === 2) {
      let litLenTable: HuffmanTable;
      let distTable: HuffmanTable;

      if (btype === 1) {
        litLenTable = FIXED_LIT_LEN_TABLE;
        distTable = FIXED_DIST_TABLE;
      } else {
        const hlit = reader.readBits(5);
        const hdist = reader.readBits(5);
        const hclen = reader.readBits(4);
        if (hlit < 0 || hdist < 0 || hclen < 0) return null;

        const numLitLen = hlit + 257;
        const numDist = hdist + 1;
        const numCodeLen = hclen + 4;
        if (numLitLen > 286 || numDist > 30) return null;

        const codeLenLengths = new Uint8Array(19);
        for (let i = 0; i < numCodeLen; i++) {
          const v = reader.readBits(3);
          if (v < 0) return null;
          codeLenLengths[CODE_LENGTH_ORDER[i]] = v;
        }
        const codeLenTable = buildHuffmanTable(codeLenLengths, 19);
        if (!codeLenTable || codeLenTable.maxBits === 0) return null;

        const totalCodes = numLitLen + numDist;
        const combined = new Uint8Array(totalCodes);
        let idx = 0;
        while (idx < totalCodes) {
          const sym = reader.decodeSymbol(codeLenTable);
          if (sym < 0) return null;
          if (sym <= 15) {
            combined[idx++] = sym;
          } else if (sym === 16) {
            if (idx === 0) return null;
            const extra = reader.readBits(2);
            if (extra < 0) return null;
            const repeat = 3 + extra;
            if (idx + repeat > totalCodes) return null;
            const prev = combined[idx - 1];
            for (let r = 0; r < repeat; r++) combined[idx++] = prev;
          } else if (sym === 17) {
            const extra = reader.readBits(3);
            if (extra < 0) return null;
            const repeat = 3 + extra;
            if (idx + repeat > totalCodes) return null;
            idx += repeat; // already zero-filled
          } else if (sym === 18) {
            const extra = reader.readBits(7);
            if (extra < 0) return null;
            const repeat = 11 + extra;
            if (idx + repeat > totalCodes) return null;
            idx += repeat; // already zero-filled
          } else {
            return null;
          }
        }

        // End-of-block symbol (256) MUST have a non-zero code length
        if (combined[256] === 0) return null;

        const builtLit = buildHuffmanTable(combined.subarray(0, numLitLen), numLitLen);
        const builtDist = buildHuffmanTable(
          combined.subarray(numLitLen, totalCodes),
          numDist
        );
        if (!builtLit || !builtDist) return null;
        litLenTable = builtLit;
        distTable = builtDist;
      }

      // Decode symbols until EOB (256)
      while (true) {
        const sym = reader.decodeSymbol(litLenTable);
        if (sym < 0) return null;
        if (sym < 256) {
          if (outPos >= expectedOutputBytes) return null;
          out[outPos++] = sym;
        } else if (sym === 256) {
          break;
        } else if (sym <= 285) {
          const lenIdx = sym - 257;
          const extraLenBits = LENGTH_EXTRA[lenIdx];
          const extraLen = reader.readBits(extraLenBits);
          if (extraLen < 0) return null;
          const copyLen = LENGTH_BASE[lenIdx] + extraLen;

          const distSym = reader.decodeSymbol(distTable);
          if (distSym < 0 || distSym >= 30) return null;
          const extraDistBits = DIST_EXTRA[distSym];
          const extraDist = reader.readBits(extraDistBits);
          if (extraDist < 0) return null;
          const dist = DIST_BASE[distSym] + extraDist;

          if (dist > outPos || outPos + copyLen > expectedOutputBytes) return null;
          for (let i = 0; i < copyLen; i++) {
            out[outPos] = out[outPos - dist];
            outPos++;
          }
        } else {
          return null;
        }
      }
    } else {
      // Reserved btype === 3 is invalid per RFC 1951
      return null;
    }
  }

  // Must match exact expected scanline byte count
  if (outPos !== expectedOutputBytes) return null;

  // Verify there are no trailing unconsumed bytes before the 4-byte Adler-32 trailer
  reader.alignToByte();
  if (reader.remainingAlignedBytes() !== 0) return null;

  const expectedAdler =
    ((zlibBytes[deflateEnd] << 24) |
      (zlibBytes[deflateEnd + 1] << 16) |
      (zlibBytes[deflateEnd + 2] << 8) |
      zlibBytes[deflateEnd + 3]) >>>
    0;
  const actualAdler = computeAdler32(out, outPos);
  if (actualAdler !== expectedAdler) return null;

  return out;
}

export interface PngScanlinePassSpec {
  rows: number;
  rowBytes: number; // includes 1 filter byte
}

export interface PngScanlineLayout {
  totalBytes: number;
  passes: PngScanlinePassSpec[];
}

const ADAM7_X_START = [0, 4, 0, 2, 0, 1, 0];
const ADAM7_X_STEP = [8, 8, 4, 4, 2, 2, 1];
const ADAM7_Y_START = [0, 0, 4, 0, 2, 0, 1];
const ADAM7_Y_STEP = [8, 8, 8, 4, 4, 2, 2];

function getPngChannels(colorType: number): number {
  switch (colorType) {
    case 0:
      return 1;
    case 2:
      return 3;
    case 3:
      return 1;
    case 4:
      return 2;
    case 6:
      return 4;
    default:
      return 0;
  }
}

export function computePngScanlineLayout(
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlaceMethod: number
): PngScanlineLayout | null {
  const channels = getPngChannels(colorType);
  if (channels === 0 || width <= 0 || height <= 0) return null;
  const bitsPerPixel = channels * bitDepth;

  if (interlaceMethod === 0) {
    const rowBytes = 1 + Math.ceil((width * bitsPerPixel) / 8);
    const totalBytes = rowBytes * height;
    if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) return null;
    return {
      totalBytes,
      passes: [{ rows: height, rowBytes }],
    };
  }

  if (interlaceMethod === 1) {
    const passes: PngScanlinePassSpec[] = [];
    let totalBytes = 0;
    for (let p = 0; p < 7; p++) {
      const passW =
        width > ADAM7_X_START[p]
          ? Math.ceil((width - ADAM7_X_START[p]) / ADAM7_X_STEP[p])
          : 0;
      const passH =
        height > ADAM7_Y_START[p]
          ? Math.ceil((height - ADAM7_Y_START[p]) / ADAM7_Y_STEP[p])
          : 0;
      if (passW > 0 && passH > 0) {
        const rowBytes = 1 + Math.ceil((passW * bitsPerPixel) / 8);
        totalBytes += rowBytes * passH;
        if (!Number.isSafeInteger(totalBytes)) return null;
        passes.push({ rows: passH, rowBytes });
      }
    }
    return totalBytes > 0 ? { totalBytes, passes } : null;
  }

  return null;
}

export function verifyPngScanlineFilterBytes(
  inflated: Uint8Array,
  layout: PngScanlineLayout
): boolean {
  if (inflated.length !== layout.totalBytes) return false;
  let offset = 0;
  for (const pass of layout.passes) {
    for (let r = 0; r < pass.rows; r++) {
      const filterByte = inflated[offset];
      if (filterByte > 4) return false;
      offset += pass.rowBytes;
    }
  }
  return offset === layout.totalBytes;
}

/**
 * Validates the concatenated IDAT zlib/DEFLATE stream against PNG IHDR geometry.
 * Returns:
 * - 'valid': zlib + DEFLATE + Adler-32 + exact scanline length + all filter bytes 0..4 passed
 * - 'invalid': stream is corrupted, truncated, or violates PNG scanline geometry
 * - 'exceeds_sync_limit': image is valid in header bounds but uncompressed scanlines > 64 MiB
 */
export function validatePngIdatStream(
  idatZlibStream: Uint8Array,
  ihdr: {
    width: number;
    height: number;
    bitDepth: number;
    colorType: number;
    interlaceMethod: number;
  }
): 'valid' | 'invalid' | 'exceeds_sync_limit' {
  const layout = computePngScanlineLayout(
    ihdr.width,
    ihdr.height,
    ihdr.bitDepth,
    ihdr.colorType,
    ihdr.interlaceMethod
  );
  if (!layout) return 'invalid';
  if (layout.totalBytes > MAX_SYNC_PNG_SCANLINE_BYTES) {
    return 'exceeds_sync_limit';
  }
  const inflated = inflateZlibExact(idatZlibStream, layout.totalBytes);
  if (!inflated) return 'invalid';
  return verifyPngScanlineFilterBytes(inflated, layout) ? 'valid' : 'invalid';
}
