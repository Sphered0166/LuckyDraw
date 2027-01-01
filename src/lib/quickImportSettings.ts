/**
 * 快速匯入的「設定」工作表（可以沒有）：一列一項，第一欄是項目、第二欄是內容。
 * 只收和「名額抽不抽得滿、名單怎麼顯示」有關的抽獎規則；留白的項目維持目前的設定。
 */

import type { DrawSettings, WinnerSort } from '../store/types'
import { MAX_WINS_LIMIT } from './drawLimits.ts'
import { WINNER_SORT_LABELS } from './winnerPages.ts'
import { hasContent, headerKey, wholeNumber, type SheetRows } from './quickImportShared.ts'

export type ImportedSettings = Partial<Pick<DrawSettings, 'maxWinsPerPerson' | 'winnerSort'>>
export type SettingsPart = { settings: ImportedSettings; warnings: string[] }

type Item = 'maxWins' | 'winnerSort'

const ITEMS: Record<string, Item> = {
  每人最多中獎次數: 'maxWins', 每人中獎次數: 'maxWins', 每人最多中幾次: 'maxWins', 最多中獎次數: 'maxWins', 中獎次數上限: 'maxWins',
  得主名單排序: 'winnerSort', 得主排序: 'winnerSort', 名單排序: 'winnerSort', 分頁排序: 'winnerSort', 得主名單分頁排序: 'winnerSort',
}

const SORT_WORDS: Record<string, WinnerSort> = {
  部門: 'dept', 照部門: 'dept', 按部門: 'dept',
  工號: 'id', 照工號: 'id', 按工號: 'id',
  姓名: 'name', 照姓名: 'name', 按姓名: 'name',
  分區: 'zone', 照分區: 'zone', 按分區: 'zone',
  抽出順序: 'draw', 照抽出順序: 'draw', 不排序: 'draw', 不重排: 'draw',
}

/** 第一列如果是欄位名稱（「項目 / 內容」）就略過 */
const TITLE_CELLS = new Set(['項目', '設定', '設定項目', '名稱', '規則'])

export const SORT_HINT = '部門、工號、姓名、分區、抽出順序'
const sortName = (sort: WinnerSort) => WINNER_SORT_LABELS[sort].replace(/（.*$/, '')

/** 確認視窗裡的一行說明 */
export function describeSettings(settings: ImportedSettings): string {
  const parts = [
    settings.maxWinsPerPerson !== undefined && `每人最多中獎 ${settings.maxWinsPerPerson} 次`,
    settings.winnerSort !== undefined && `得主名單分頁時照「${sortName(settings.winnerSort)}」排`,
  ].filter(Boolean)
  return parts.join('；')
}

export function planSettings(sheet: SheetRows): SettingsPart | string {
  const where = `「${sheet.name}」工作表`
  const settings: ImportedSettings = {}
  const warnings: string[] = []
  if (!hasContent(sheet)) return { settings, warnings }
  for (let index = 0; index < sheet.rows.length; index++) {
    const [rawName = '', rawValue = ''] = sheet.rows[index]
    const name = rawName.trim()
    const value = rawValue.trim()
    if (!name || TITLE_CELLS.has(name)) continue
    const key = headerKey(name)
    if (!Object.hasOwn(ITEMS, key)) {
      warnings.push(`${where}第 ${index + 1} 列的「${name}」不是可以匯入的設定項目，已略過`)
      continue
    }
    if (!value) continue
    const at = `${where}第 ${index + 1} 列`
    if (ITEMS[key] === 'maxWins') {
      const times = wholeNumber(value)
      if (times === null || times < 1 || times > MAX_WINS_LIMIT) return `${at}的「${name}」要填 1 到 ${MAX_WINS_LIMIT} 的整數（目前是「${value}」）`
      settings.maxWinsPerPerson = times
      continue
    }
    const word = headerKey(value)
    if (!Object.hasOwn(SORT_WORDS, word)) return `${at}的「${name}」看不懂（目前是「${value}」）。可以填：${SORT_HINT}`
    settings.winnerSort = SORT_WORDS[word]
  }
  return { settings, warnings }
}
