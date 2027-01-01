/** 快速匯入各個工作表共用的小工具（規則總覽見 quickImport.ts） */

import { nameKey } from './zones.ts'

export type SheetRows = { name: string; rows: readonly (readonly string[])[] }

export const sheetKey = (name: string) => nameKey(name).toLowerCase()

/** 表頭的比對：不分全形半形、大小寫，空白與常見的分隔符號拿掉 */
export const headerKey = (cell: string) => cell.normalize('NFKC').trim().toLowerCase().replace(/[\s_\-/]+/g, '')

const UNZONED_WORDS = new Set(['未分區', '不分區'].map(nameKey))
export const isUnzonedWord = (zone: string) => UNZONED_WORDS.has(nameKey(zone))

/** 「VIP」「vip」「ＶＩＰ」是同一個分區：一律用第一次登記的寫法 */
export function zoneSpelling() {
  const known = new Map<string, string>()
  return {
    of(zone: string): string {
      const key = nameKey(zone)
      if (!known.has(key)) known.set(key, zone)
      return known.get(key)!
    },
    all: () => [...known.values()],
  }
}
export type Spelling = ReturnType<typeof zoneSpelling>

/** 提醒裡列舉名字：只列前幾個，其餘用「等 N 筆」帶過（一份檔案可以有上萬列） */
export function listSome(items: readonly string[], max = 8): string {
  const shown = items.slice(0, max).map((item) => (item.length > 24 ? `${item.slice(0, 24)}…` : item)).join('、')
  return items.length > max ? `${shown} 等 ${items.length} 筆` : shown
}

/** 表頭最多往下找幾列：表頭上面常有一列標題（「2027 尾牙名單」）或空白列 */
const HEADER_SCAN_ROWS = 5

/**
 * 找出表頭在哪一列。從第一個有內容的列開始，最多看 HEADER_SCAN_ROWS 列有內容的列；
 * 都不像表頭就回傳 null。index 是工作表裡的列（從 0 起算），錯誤訊息的列號才對得上 Excel。
 */
export function findHeader<T>(sheet: SheetRows, detect: (row: readonly string[]) => T | null): { index: number; columns: T } | null {
  let seen = 0
  for (let index = 0; index < sheet.rows.length && seen < HEADER_SCAN_ROWS; index++) {
    const row = sheet.rows[index]
    if (!row.some((cell) => cell)) continue
    seen += 1
    const columns = detect(row)
    if (columns) return { index, columns }
  }
  return null
}

export const hasContent = (sheet: SheetRows) => sheet.rows.some((row) => row.some((cell) => cell))

/** 試算表的數字：容許全形數字與千分位，不收小數、負數與文字 */
export function wholeNumber(text: string): number | null {
  const clean = text.normalize('NFKC').replace(/[,\s]/g, '')
  return /^\d{1,9}$/.test(clean) ? Number(clean) : null
}
