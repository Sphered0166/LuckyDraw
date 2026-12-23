/**
 * 零依賴標準 QR Code 編碼器（ISO/IEC 18004，Byte 模式，糾錯等級 M，支援 Version 1–10）。
 * 覆蓋最長 213 位元組的 UTF-8 連結，完全離線執行，直接輸出矩陣或 SVG 路徑。
 */

type VersionSpec = {
  version: number
  totalCodewords: number
  ecPerBlock: number
  blocks: Array<{ count: number; dataCodewords: number }>
  alignment: number[]
}

/** ISO/IEC 18004 Table 9 — EC Level M, Versions 1..10 */
const VERSIONS_M: VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, blocks: [{ count: 1, dataCodewords: 16 }], alignment: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, blocks: [{ count: 1, dataCodewords: 28 }], alignment: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, blocks: [{ count: 1, dataCodewords: 44 }], alignment: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, blocks: [{ count: 2, dataCodewords: 32 }], alignment: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, blocks: [{ count: 2, dataCodewords: 43 }], alignment: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, blocks: [{ count: 4, dataCodewords: 27 }], alignment: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, blocks: [{ count: 4, dataCodewords: 31 }], alignment: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, blocks: [{ count: 2, dataCodewords: 38 }, { count: 2, dataCodewords: 39 }], alignment: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, blocks: [{ count: 3, dataCodewords: 36 }, { count: 2, dataCodewords: 37 }], alignment: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, blocks: [{ count: 4, dataCodewords: 43 }, { count: 1, dataCodewords: 44 }], alignment: [6, 28, 50] },
]

/* GF(256) with primitive polynomial 0x11d */
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsComputeEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount)
  const rem = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0]
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor)
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor)
  }
  return rem
}

function dataCapacityBytes(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, b) => sum + b.count * b.dataCodewords, 0)
}

function pickVersion(byteLength: number): VersionSpec {
  for (const spec of VERSIONS_M) {
    const countBits = spec.version <= 9 ? 8 : 16
    const capBits = dataCapacityBytes(spec) * 8
    const neededBits = 4 + countBits + byteLength * 8
    if (neededBits <= capBits) return spec
  }
  throw new Error('QR Code 內容過長，超出 Version 10 容量')
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const capacity = dataCapacityBytes(spec)
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1)
  }

  // Byte mode indicator: 0100
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (let i = 0; i < bytes.length; i += 1) pushBits(bytes[i], 8)

  // Terminator (up to 4 zero bits)
  const capBits = capacity * 8
  const term = Math.min(4, capBits - bits.length)
  for (let i = 0; i < term; i += 1) bits.push(0)

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0)

  const out = new Uint8Array(capacity)
  const byteCount = bits.length / 8
  for (let i = 0; i < byteCount; i += 1) {
    let b = 0
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i * 8 + j]
    out[i] = b
  }

  // Alternating pad bytes 0xEC, 0x11
  let padToggle = true
  for (let i = byteCount; i < capacity; i += 1) {
    out[i] = padToggle ? 0xec : 0x11
    padToggle = !padToggle
  }
  return out
}

function interleaveBlocks(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0

  for (const group of spec.blocks) {
    for (let i = 0; i < group.count; i += 1) {
      const slice = data.subarray(offset, offset + group.dataCodewords)
      offset += group.dataCodewords
      dataBlocks.push(slice)
      ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock))
    }
  }

  const out = new Uint8Array(spec.totalCodewords)
  let pos = 0
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length))
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out[pos++] = block[i]
    }
  }
  return out
}

function formatBits(mask: number): number {
  // EC level M = 00
  const data = (0b00 << 3) | (mask & 7)
  let rem = data << 10
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function versionBits(version: number): number {
  let rem = version << 12
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12)
  }
  return (version << 12) | rem
}

function buildFunctionLayer(spec: VersionSpec): { size: number; modules: Uint8Array; isFunc: Uint8Array } {
  const size = spec.version * 4 + 17
  const modules = new Uint8Array(size * size)
  const isFunc = new Uint8Array(size * size)

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return
    const idx = r * size + c
    modules[idx] = dark ? 1 : 0
    isFunc[idx] = 1
  }

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || c < 0 || r >= size || c >= size) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3))
        const dark = inOuter && (dist === 3 || dist <= 1)
        setFunc(r, c, dark)
      }
    }
  }

  // Timing patterns first (finders/alignment can overwrite safely)
  for (let i = 0; i < size; i += 1) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Three finder patterns + separators
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Alignment patterns
  const centers = spec.alignment
  for (const r of centers) {
    for (const c of centers) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)) continue
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(r + dr, c + dc, dist === 2 || dist === 0)
        }
      }
    }
  }

  // Reserve format info strips + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunc(8, i, false)
    setFunc(i, 8, false)
  }
  setFunc(size - 8, 8, true)

  // Version info blocks (version >= 7)
  if (spec.version >= 7) {
    const bits = versionBits(spec.version)
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunc(a, b, dark)
      setFunc(b, a, dark)
    }
  }

  return { size, modules, isFunc }
}

function placeData(size: number, modules: Uint8Array, isFunc: Uint8Array, codewords: Uint8Array) {
  let bitIndex = 0
  const totalBits = codewords.length * 8
  let upward = true

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx
        const idx = r * size + c
        if (isFunc[idx]) continue
        let dark = 0
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1
          bitIndex += 1
        }
        modules[idx] = dark
      }
    }
    upward = !upward
  }
}

function maskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return false
  }
}

function writeFormatInfo(size: number, modules: Uint8Array, mask: number) {
  const bits = formatBits(mask)
  const bit = (i: number) => (bits >>> i) & 1

  // Top-left around finder
  for (let i = 0; i <= 5; i += 1) modules[i * size + 8] = bit(i)
  modules[7 * size + 8] = bit(6)
  modules[8 * size + 8] = bit(7)
  modules[8 * size + 7] = bit(8)
  for (let i = 9; i < 15; i += 1) modules[8 * size + (14 - i)] = bit(i)

  // Top-right & bottom-left
  for (let i = 0; i < 8; i += 1) modules[8 * size + (size - 1 - i)] = bit(i)
  for (let i = 8; i < 15; i += 1) modules[(size - 15 + i) * size + 8] = bit(i)
  modules[(size - 8) * size + 8] = 1
}

function penaltyScore(size: number, modules: Uint8Array): number {
  let score = 0
  const at = (r: number, c: number) => modules[r * size + c]

  // Rule 1: runs of >= 5 same-color modules in rows and columns
  for (let r = 0; r < size; r += 1) {
    let runColor = at(r, 0)
    let runLen = 1
    for (let c = 1; c < size; c += 1) {
      if (at(r, c) === runColor) {
        runLen += 1
        if (runLen === 5) score += 3
        else if (runLen > 5) score += 1
      } else {
        runColor = at(r, c)
        runLen = 1
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = at(0, c)
    let runLen = 1
    for (let r = 1; r < size; r += 1) {
      if (at(r, c) === runColor) {
        runLen += 1
        if (runLen === 5) score += 3
        else if (runLen > 5) score += 1
      } else {
        runColor = at(r, c)
        runLen = 1
      }
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = at(r, c)
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) score += 3
    }
  }

  // Rule 3: finder-like patterns 10111010000 or 00001011101
  const matchLine = (getter: (i: number) => number) => {
    for (let i = 0; i <= size - 11; i += 1) {
      const a =
        getter(i) === 1 && getter(i + 1) === 0 && getter(i + 2) === 1 && getter(i + 3) === 1 &&
        getter(i + 4) === 1 && getter(i + 5) === 0 && getter(i + 6) === 1 && getter(i + 7) === 0 &&
        getter(i + 8) === 0 && getter(i + 9) === 0 && getter(i + 10) === 0
      const b =
        getter(i) === 0 && getter(i + 1) === 0 && getter(i + 2) === 0 && getter(i + 3) === 0 &&
        getter(i + 4) === 1 && getter(i + 5) === 0 && getter(i + 6) === 1 && getter(i + 7) === 1 &&
        getter(i + 8) === 1 && getter(i + 9) === 0 && getter(i + 10) === 1
      if (a || b) score += 40
    }
  }
  for (let r = 0; r < size; r += 1) matchLine((c) => at(r, c))
  for (let c = 0; c < size; c += 1) matchLine((r) => at(r, c))

  // Rule 4: dark module balance
  let dark = 0
  for (let i = 0; i < modules.length; i += 1) dark += modules[i]
  const pct = (dark * 100) / modules.length
  const deviation = Math.floor(Math.abs(pct - 50) / 5)
  score += deviation * 10

  return score
}

export type QrMatrix = {
  version: number
  size: number
  modules: Uint8Array
}

export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const spec = pickVersion(bytes.length)
  const data = encodeDataCodewords(bytes, spec)
  const codewords = interleaveBlocks(data, spec)
  const { size, modules: base, isFunc } = buildFunctionLayer(spec)
  placeData(size, base, isFunc, codewords)

  let bestMask = 0
  let bestScore = Number.POSITIVE_INFINITY
  let bestModules = base

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(base)
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c
        if (!isFunc[idx] && maskPredicate(mask, r, c)) {
          candidate[idx] ^= 1
        }
      }
    }
    writeFormatInfo(size, candidate, mask)
    const score = penaltyScore(size, candidate)
    if (score < bestScore) {
      bestScore = score
      bestMask = mask
      bestModules = candidate
    }
  }

  void bestMask
  return { version: spec.version, size, modules: bestModules }
}

/** 將 QR 矩陣轉為單條 SVG path（含 quiet zone = 4 模組） */
export function qrSvgPath(qr: QrMatrix, quiet = 4): { viewBox: number; d: string } {
  const parts: string[] = []
  for (let r = 0; r < qr.size; r += 1) {
    for (let c = 0; c < qr.size; c += 1) {
      if (qr.modules[r * qr.size + c]) {
        parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`)
      }
    }
  }
  return { viewBox: qr.size + quiet * 2, d: parts.join('') }
}
