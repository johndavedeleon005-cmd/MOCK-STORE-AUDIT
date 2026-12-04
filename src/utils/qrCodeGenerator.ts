/**
 * Pure TypeScript ISO/IEC 18004 QR Code Generator (Versions 1–15, Byte Mode, ECC Level M & L).
 * Zero external runtime dependencies — works identically in browser, SSR, PDF/Docx exporters, and GitHub Pages.
 */

export type QrEccLevel = 'L' | 'M';

interface VersionSpec {
  totalCodewords: number;
  ecCodewordsPerBlock: number;
  numBlocksGroup1: number;
  dataCodewordsGroup1: number;
  numBlocksGroup2: number;
  dataCodewordsGroup2: number;
}

// ISO/IEC 18004 Table 9 — Error Correction Level L (Versions 1..15)
const VERSION_SPECS_L: Record<number, VersionSpec> = {
  1: { totalCodewords: 26, ecCodewordsPerBlock: 7, numBlocksGroup1: 1, dataCodewordsGroup1: 19, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  2: { totalCodewords: 44, ecCodewordsPerBlock: 10, numBlocksGroup1: 1, dataCodewordsGroup1: 34, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  3: { totalCodewords: 70, ecCodewordsPerBlock: 15, numBlocksGroup1: 1, dataCodewordsGroup1: 55, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  4: { totalCodewords: 100, ecCodewordsPerBlock: 20, numBlocksGroup1: 1, dataCodewordsGroup1: 80, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  5: { totalCodewords: 134, ecCodewordsPerBlock: 26, numBlocksGroup1: 1, dataCodewordsGroup1: 108, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  6: { totalCodewords: 172, ecCodewordsPerBlock: 18, numBlocksGroup1: 2, dataCodewordsGroup1: 68, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  7: { totalCodewords: 196, ecCodewordsPerBlock: 20, numBlocksGroup1: 2, dataCodewordsGroup1: 78, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  8: { totalCodewords: 242, ecCodewordsPerBlock: 24, numBlocksGroup1: 2, dataCodewordsGroup1: 97, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  9: { totalCodewords: 292, ecCodewordsPerBlock: 30, numBlocksGroup1: 2, dataCodewordsGroup1: 116, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  10: { totalCodewords: 346, ecCodewordsPerBlock: 18, numBlocksGroup1: 2, dataCodewordsGroup1: 68, numBlocksGroup2: 2, dataCodewordsGroup2: 69 },
  11: { totalCodewords: 404, ecCodewordsPerBlock: 20, numBlocksGroup1: 4, dataCodewordsGroup1: 81, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  12: { totalCodewords: 466, ecCodewordsPerBlock: 24, numBlocksGroup1: 2, dataCodewordsGroup1: 92, numBlocksGroup2: 2, dataCodewordsGroup2: 93 },
  13: { totalCodewords: 532, ecCodewordsPerBlock: 26, numBlocksGroup1: 4, dataCodewordsGroup1: 107, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  14: { totalCodewords: 581, ecCodewordsPerBlock: 30, numBlocksGroup1: 3, dataCodewordsGroup1: 115, numBlocksGroup2: 1, dataCodewordsGroup2: 116 },
  15: { totalCodewords: 655, ecCodewordsPerBlock: 22, numBlocksGroup1: 5, dataCodewordsGroup1: 87, numBlocksGroup2: 1, dataCodewordsGroup2: 88 },
};

// ISO/IEC 18004 Table 9 — Error Correction Level M (Versions 1..15)
const VERSION_SPECS_M: Record<number, VersionSpec> = {
  1: { totalCodewords: 26, ecCodewordsPerBlock: 10, numBlocksGroup1: 1, dataCodewordsGroup1: 16, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  2: { totalCodewords: 44, ecCodewordsPerBlock: 16, numBlocksGroup1: 1, dataCodewordsGroup1: 28, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  3: { totalCodewords: 70, ecCodewordsPerBlock: 26, numBlocksGroup1: 1, dataCodewordsGroup1: 44, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  4: { totalCodewords: 100, ecCodewordsPerBlock: 18, numBlocksGroup1: 2, dataCodewordsGroup1: 32, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  5: { totalCodewords: 134, ecCodewordsPerBlock: 24, numBlocksGroup1: 2, dataCodewordsGroup1: 43, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  6: { totalCodewords: 172, ecCodewordsPerBlock: 16, numBlocksGroup1: 4, dataCodewordsGroup1: 27, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  7: { totalCodewords: 196, ecCodewordsPerBlock: 18, numBlocksGroup1: 4, dataCodewordsGroup1: 31, numBlocksGroup2: 0, dataCodewordsGroup2: 0 },
  8: { totalCodewords: 242, ecCodewordsPerBlock: 22, numBlocksGroup1: 2, dataCodewordsGroup1: 38, numBlocksGroup2: 2, dataCodewordsGroup2: 39 },
  9: { totalCodewords: 292, ecCodewordsPerBlock: 22, numBlocksGroup1: 3, dataCodewordsGroup1: 36, numBlocksGroup2: 2, dataCodewordsGroup2: 37 },
  10: { totalCodewords: 346, ecCodewordsPerBlock: 26, numBlocksGroup1: 4, dataCodewordsGroup1: 43, numBlocksGroup2: 1, dataCodewordsGroup2: 44 },
  11: { totalCodewords: 404, ecCodewordsPerBlock: 30, numBlocksGroup1: 1, dataCodewordsGroup1: 50, numBlocksGroup2: 4, dataCodewordsGroup2: 51 },
  12: { totalCodewords: 466, ecCodewordsPerBlock: 22, numBlocksGroup1: 6, dataCodewordsGroup1: 36, numBlocksGroup2: 2, dataCodewordsGroup2: 37 },
  13: { totalCodewords: 532, ecCodewordsPerBlock: 22, numBlocksGroup1: 8, dataCodewordsGroup1: 37, numBlocksGroup2: 1, dataCodewordsGroup2: 38 },
  14: { totalCodewords: 581, ecCodewordsPerBlock: 24, numBlocksGroup1: 4, dataCodewordsGroup1: 40, numBlocksGroup2: 5, dataCodewordsGroup2: 41 },
  15: { totalCodewords: 655, ecCodewordsPerBlock: 24, numBlocksGroup1: 5, dataCodewordsGroup1: 41, numBlocksGroup2: 5, dataCodewordsGroup2: 42 },
};

// Alignment pattern center coordinates for Versions 1..15
const ALIGNMENT_PATTERNS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66],
  15: [6, 26, 48, 70],
};

// GF(256) exponent & log tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function getGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeReedSolomon(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = getGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecLen - 1] = gfMul(gen[ecLen], factor);
  }
  return rem;
}

function getDataCapacityBytes(version: number, spec: VersionSpec): number {
  const totalDataCodewords =
    spec.numBlocksGroup1 * spec.dataCodewordsGroup1 +
    spec.numBlocksGroup2 * spec.dataCodewordsGroup2;
  const countBits = version <= 9 ? 8 : 16;
  // 4 bits mode indicator + countBits
  return Math.floor((totalDataCodewords * 8 - 4 - countBits) / 8);
}

function selectVersionAndSpec(
  byteLength: number,
  preferredLevel: QrEccLevel
): { version: number; level: QrEccLevel; spec: VersionSpec } {
  const levels: QrEccLevel[] =
    preferredLevel === 'M' ? ['M', 'L'] : ['L', 'M'];
  for (const level of levels) {
    const table = level === 'M' ? VERSION_SPECS_M : VERSION_SPECS_L;
    for (let v = 1; v <= 15; v++) {
      const spec = table[v];
      if (byteLength <= getDataCapacityBytes(v, spec)) {
        return { version: v, level, spec };
      }
    }
  }
  return { version: 15, level: 'L', spec: VERSION_SPECS_L[15] };
}

function encodeDataCodewords(
  bytes: Uint8Array,
  version: number,
  spec: VersionSpec
): Uint8Array {
  const totalDataCodewords =
    spec.numBlocksGroup1 * spec.dataCodewordsGroup1 +
    spec.numBlocksGroup2 * spec.dataCodewordsGroup2;
  const totalBitsCapacity = totalDataCodewords * 8;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);

  // Character count indicator
  const countBits = version <= 9 ? 8 : 16;
  pushBits(bytes.length, countBits);

  // Payload bytes
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, totalBitsCapacity - bits.length);
  pushBits(0, terminatorLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  // Convert to byte array and pad alternating 0xEC, 0x11
  const codewords = new Uint8Array(totalDataCodewords);
  const currentBytes = bits.length / 8;
  for (let i = 0; i < currentBytes; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    codewords[i] = b;
  }

  const padBytes = [0xec, 0x11];
  for (let i = currentBytes; i < totalDataCodewords; i++) {
    codewords[i] = padBytes[(i - currentBytes) % 2];
  }

  return codewords;
}

function interleaveBlocks(
  dataCodewords: Uint8Array,
  spec: VersionSpec
): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.numBlocksGroup1; i++) {
    const block = dataCodewords.slice(offset, offset + spec.dataCodewordsGroup1);
    offset += spec.dataCodewordsGroup1;
    dataBlocks.push(block);
    ecBlocks.push(computeReedSolomon(block, spec.ecCodewordsPerBlock));
  }

  for (let i = 0; i < spec.numBlocksGroup2; i++) {
    const block = dataCodewords.slice(offset, offset + spec.dataCodewordsGroup2);
    offset += spec.dataCodewordsGroup2;
    dataBlocks.push(block);
    ecBlocks.push(computeReedSolomon(block, spec.ecCodewordsPerBlock));
  }

  const result = new Uint8Array(spec.totalCodewords);
  let outIdx = 0;
  const maxDataLen = Math.max(
    spec.dataCodewordsGroup1,
    spec.dataCodewordsGroup2
  );

  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) {
        result[outIdx++] = dataBlocks[b][col];
      }
    }
  }

  for (let col = 0; col < spec.ecCodewordsPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      result[outIdx++] = ecBlocks[b][col];
    }
  }

  return result;
}

function computeFormatBits(level: QrEccLevel, mask: number): number {
  // Level L = 01 (1), Level M = 00 (0)
  const ecIndicator = level === 'L' ? 0b01 : 0b00;
  const data = (ecIndicator << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function placeFinderPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
  size: number
) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const isSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      modules[r][c] = !isSeparator && (isBorder || isInner);
      isFunction[r][c] = true;
    }
  }
}

function placeAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number
) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = centerRow + dr;
      const c = centerCol + dc;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r][c] = dist !== 1;
      isFunction[r][c] = true;
    }
  }
}

function drawFormatBits(
  modules: boolean[][],
  isFunction: boolean[][],
  level: QrEccLevel,
  mask: number,
  size: number
) {
  const bits = computeFormatBits(level, mask);

  // Top-left copy
  for (let i = 0; i <= 5; i++) {
    modules[8][i] = ((bits >>> i) & 1) !== 0;
    isFunction[8][i] = true;
  }
  modules[8][7] = ((bits >>> 6) & 1) !== 0;
  isFunction[8][7] = true;
  modules[8][8] = ((bits >>> 7) & 1) !== 0;
  isFunction[8][8] = true;
  modules[7][8] = ((bits >>> 8) & 1) !== 0;
  isFunction[7][8] = true;
  for (let i = 9; i < 15; i++) {
    modules[14 - i][8] = ((bits >>> i) & 1) !== 0;
    isFunction[14 - i][8] = true;
  }

  // Top-right and bottom-left copies
  for (let i = 0; i < 8; i++) {
    modules[8][size - 1 - i] = ((bits >>> i) & 1) !== 0;
    isFunction[8][size - 1 - i] = true;
  }
  for (let i = 8; i < 15; i++) {
    modules[size - 15 + i][8] = ((bits >>> i) & 1) !== 0;
    isFunction[size - 15 + i][8] = true;
  }

  // Dark module
  modules[size - 8][8] = true;
  isFunction[size - 8][8] = true;
}

function drawVersionBits(
  modules: boolean[][],
  isFunction: boolean[][],
  version: number,
  size: number
) {
  if (version < 7) return;
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const bit = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    modules[a][b] = bit;
    isFunction[a][b] = true;
    modules[b][a] = bit;
    isFunction[b][a] = true;
  }
}

function shouldFlipForMask(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function computeMaskPenalty(modules: boolean[][], size: number): number {
  let penalty = 0;

  // Rule 1: 5+ consecutive same-colored modules in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: Dark/light balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  if (k > 0) penalty += k * 10;

  return penalty;
}

/**
 * Encodes an arbitrary string into a 2D boolean QR Code matrix (`true` = dark module).
 */
export function generateQrCodeMatrix(
  text: string,
  preferredLevel: QrEccLevel = 'M'
): boolean[][] {
  const utf8Bytes = new TextEncoder().encode(text || ' ');
  const { version, level, spec } = selectVersionAndSpec(
    utf8Bytes.length,
    preferredLevel
  );
  const clampedBytes =
    utf8Bytes.length > getDataCapacityBytes(version, spec)
      ? utf8Bytes.slice(0, getDataCapacityBytes(version, spec))
      : utf8Bytes;

  const dataCodewords = encodeDataCodewords(clampedBytes, version, spec);
  const allCodewords = interleaveBlocks(dataCodewords, spec);

  const size = version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );
  const isFunction: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );

  // 1. Finder patterns
  placeFinderPattern(modules, isFunction, 0, 0, size);
  placeFinderPattern(modules, isFunction, 0, size - 7, size);
  placeFinderPattern(modules, isFunction, size - 7, 0, size);

  // 2. Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0;
    modules[6][i] = bit;
    isFunction[6][i] = true;
    modules[i][6] = bit;
    isFunction[i][6] = true;
  }

  // 3. Alignment patterns
  const coords = ALIGNMENT_PATTERNS[version] ?? [];
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0)
      ) {
        continue;
      }
      placeAlignmentPattern(modules, isFunction, coords[i], coords[j]);
    }
  }

  // 4. Reserve format and version areas
  drawFormatBits(modules, isFunction, level, 0, size);
  drawVersionBits(modules, isFunction, version, size);

  // 5. Place data bits in upward/downward 2-column zig-zag
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // Skip vertical timing pattern column
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = rightCol - j;
        if (!isFunction[r][c]) {
          let bit = false;
          if (bitIdx < totalBits) {
            const byteVal = allCodewords[bitIdx >>> 3];
            bit = ((byteVal >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          modules[r][c] = bit;
        }
      }
    }
    upward = !upward;
  }

  // 6. Evaluate masks 0..7 and pick lowest penalty
  let bestMask = 0;
  let bestPenalty = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = modules.map((row, r) =>
      row.map((val, c) =>
        isFunction[r][c] ? val : val !== shouldFlipForMask(mask, r, c)
      )
    );
    drawFormatBits(candidate, isFunction, level, mask, size);
    const p = computeMaskPenalty(candidate, size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestMask = mask;
    }
  }

  // Apply winning mask
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r][c] && shouldFlipForMask(bestMask, r, c)) {
        modules[r][c] = !modules[r][c];
      }
    }
  }
  drawFormatBits(modules, isFunction, level, bestMask, size);

  return modules;
}

/**
 * Renders a QR Code into a crisp PNG data URL suitable for PDF, Word (.docx), and image downloads.
 */
export function generateQrCodeDataUrl(
  text: string,
  pixelSize = 320,
  marginModules = 3
): string {
  if (typeof document === 'undefined') return '';
  const matrix = generateQrCodeMatrix(text, 'M');
  const count = matrix.length;
  const totalModules = count + marginModules * 2;

  const canvas = document.createElement('canvas');
  const scale = Math.max(4, Math.floor(pixelSize / totalModules));
  const actualSize = totalModules * scale;
  canvas.width = actualSize;
  canvas.height = actualSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, actualSize, actualSize);

  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        ctx.fillRect(
          (c + marginModules) * scale,
          (r + marginModules) * scale,
          scale,
          scale
        );
      }
    }
  }

  return canvas.toDataURL('image/png');
}

/**
 * Builds the public read-only URL for an online inspection report (including interactive graphs).
 * Automatically maps AI Studio private `ais-dev-*` preview hostnames to the shared `ais-pre-*` public URL
 * so external mobile devices scanning the QR code can open the report without developer cookies.
 */
export function buildPublicReportUrl(params: {
  reportId: string;
  shareId?: string | null;
}): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  if (url.hostname.startsWith('ais-dev-')) {
    url.hostname = url.hostname.replace(/^ais-dev-/, 'ais-pre-');
  }
  url.searchParams.delete('share');
  url.searchParams.delete('report');
  url.searchParams.delete('public');
  url.searchParams.set('public', params.reportId);
  if (params.shareId) {
    url.searchParams.set('share', params.shareId);
  }
  return url.toString();
}
