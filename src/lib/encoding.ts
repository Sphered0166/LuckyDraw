/**
 * 文字編碼偵測與解碼。
 *
 * 為什麼需要這個檔案：
 * `File.text()` 依規範永遠用 UTF-8 解碼。但 Excel「另存新檔 → CSV」預設寫的是
 * 系統 ANSI 編碼（台灣 Windows = CP950 / Big5，簡體中文 Windows = CP936 / GBK），
 * 直接當 UTF-8 解會變成一堆 U+FFFD，名單就全是亂碼。讀名單必須自己看位元組。
 *
 * 判定順序：
 *   1. BOM —— 最確定的訊號，有就直接用，不做任何猜測
 *   2. 無 BOM → 用 fatal 模式試嚴格 UTF-8（Big5 / GBK 的名單幾乎不可能碰巧通過）
 *   3. 嚴格 UTF-8 失敗 → 在 Big5 與 GB18030 之間判斷，見 detectLegacyChinese()
 */

/** 實際使用的解碼方式 */
export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'big5' | 'gb18030'

export const ENCODING_LABELS: Record<TextEncoding, string> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  big5: 'Big5（繁體中文）',
  gb18030: 'GBK / GB18030（簡體中文）',
}

export interface DecodedText {
  text: string
  /** 實際採用的編碼 */
  encoding: TextEncoding
  /** true 表示無 BOM、靠位元組特徵推斷出來的 */
  guessed: boolean
  /** 解碼後殘留的替換字元（U+FFFD）數量，> 0 說明文字本身已經壞了 */
  broken: number
}

/** 命中了明顯不是純文字的格式時丟擲，便於上層給出可操作的提示 */
export class BinaryFileError extends Error {
  readonly format: string
  constructor(format: string) {
    super(`不是純文字檔案：${format}`)
    this.name = 'BinaryFileError'
    this.format = format
  }
}

const SIG_UTF8_BOM = [0xef, 0xbb, 0xbf]
const SIG_UTF16LE_BOM = [0xff, 0xfe]
const SIG_UTF16BE_BOM = [0xfe, 0xff]

/**
 * 常見二進位格式的檔案頭。使用者把 .xlsx 改名成 .csv，
 * 或者直接用「匯出 Excel」的檔案來匯入，都會落到這裡。
 */
const BINARY_SIGNATURES: readonly { sig: readonly number[]; format: string }[] = [
  { sig: [0x50, 0x4b, 0x03, 0x04], format: 'xlsx 或壓縮包' },
  { sig: [0x50, 0x4b, 0x05, 0x06], format: 'xlsx 或壓縮包' },
  { sig: [0x50, 0x4b, 0x07, 0x08], format: 'xlsx 或壓縮包' },
  { sig: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], format: 'xls（Excel 97-2003）' },
  { sig: [0x25, 0x50, 0x44, 0x46, 0x2d], format: 'PDF' },
]

function startsWith(bytes: Uint8Array, sig: readonly number[]): boolean {
  if (bytes.length < sig.length) return false
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false
  return true
}

function countBroken(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) n++
  return n
}

function decodeWith(bytes: Uint8Array, encoding: TextEncoding, fatal = false): string {
  return new TextDecoder(encoding, { fatal }).decode(bytes)
}

function pack(text: string, encoding: TextEncoding, guessed: boolean): DecodedText {
  return { text, encoding, guessed, broken: countBroken(text) }
}

/**
 * 判斷一段非 UTF-8 的中文位元組是 Big5 還是 GB18030。
 *
 * 兩者的雙位元組範圍大量重疊，「能不能解碼」分不出來，所以比較「解出來像不像常用字」：
 *   - Big5 常用字區：首位元組 A4-C6，尾位元組 40-7E / A1-FE
 *   - GB2312 一級常用字區：首位元組 B0-D7，尾位元組 A1-FE
 * 落在常用字區的比例高者勝出；平手時以 Big5 為準（本版以台灣使用情境為主）。
 */
function detectLegacyChinese(bytes: Uint8Array): 'big5' | 'gb18030' {
  let big5 = 0
  let gb = 0
  for (let i = 0; i < bytes.length; i++) {
    const lead = bytes[i]
    if (lead < 0x81) continue
    const trail = bytes[++i] ?? 0
    const highTrail = trail >= 0xa1 && trail <= 0xfe
    if (lead >= 0xa4 && lead <= 0xc6 && (highTrail || (trail >= 0x40 && trail <= 0x7e))) big5++
    if (lead >= 0xb0 && lead <= 0xd7 && highTrail) gb++
  }
  if (gb > big5) return 'gb18030'
  try {
    decodeWith(bytes, 'big5', true)
    return 'big5'
  } catch {
    return 'gb18030' // 出現 Big5 不存在的位元組組合
  }
}

/** 探測並解碼一段文字位元組。 */
export function decodeTextBuffer(buffer: ArrayBuffer): DecodedText {
  const bytes = new Uint8Array(buffer)
  if (bytes.length === 0) return pack('', 'utf-8', false)

  // 0. 先攔掉明顯不是文字的格式，否則後面只會解出一坨垃圾
  for (const { sig, format } of BINARY_SIGNATURES) {
    if (startsWith(bytes, sig)) throw new BinaryFileError(format)
  }

  // 1. BOM 優先順序最高，命中就不再猜
  if (startsWith(bytes, SIG_UTF8_BOM)) {
    return pack(decodeWith(bytes.subarray(3), 'utf-8'), 'utf-8', false)
  }
  if (startsWith(bytes, SIG_UTF16LE_BOM)) {
    return pack(decodeWith(bytes.subarray(2), 'utf-16le'), 'utf-16le', false)
  }
  if (startsWith(bytes, SIG_UTF16BE_BOM)) {
    return pack(decodeWith(bytes.subarray(2), 'utf-16be'), 'utf-16be', false)
  }

  // 2. 無 BOM：嚴格 UTF-8 試探。fatal 模式遇到非法位元組會拋錯，
  //    這正是我們要的判據——拋錯就說明不是 UTF-8。
  try {
    return pack(decodeWith(bytes, 'utf-8', true), 'utf-8', true)
  } catch {
    /* 不是合法 UTF-8，繼續 */
  }

  // 3. 傳統中文編碼：Big5（台灣）或 GB18030（GBK 的超集）。
  //    萬一環境不支援該編碼，退回寬鬆 UTF-8 備援。
  const legacy = detectLegacyChinese(bytes)
  try {
    return pack(decodeWith(bytes, legacy), legacy, true)
  } catch {
    return pack(decodeWith(bytes, 'utf-8'), 'utf-8', true)
  }
}

/** 讀取本地檔案為文字，自動處理編碼與二進位格式。 */
export async function readTextFile(file: File): Promise<DecodedText> {
  return decodeTextBuffer(await file.arrayBuffer())
}
