/**
 * 快速匯入的名單工作表：每個工作表是一份名單，工作表名稱就是分區。
 * 同一個人出現在好幾個工作表時只算一個人、屬於多個分區（判斷方式同名單匯入，見 csv.ts）。
 */

import type { Person, RosterSettings } from '../store/types'
import { detectHeader, parsePeopleRows } from './csv.ts'
import { NO_ZONE, normalizeZone, parseZones, zonesOf } from './zones.ts'
import { findHeader, hasContent, isUnzonedWord, listSome, sheetKey, type SheetRows, type Spelling } from './quickImportShared.ts'

export type PeoplePart = { people: Person[]; roster: RosterSettings; warnings: string[] }

const UNZONED_SHEETS = new Set(
  ['名單', '參與名單', '人員名單', '抽獎名單', '全部', '全體', '全員', '所有人', '不分區', '未分區', '人員', '員工', 'people', 'all'].map(sheetKey),
)
/** Excel 預設的工作表名稱（工作表1、Sheet1）不是有意取的分區名稱 */
const DEFAULT_SHEET_NAME = /^(sheet|工作表|工作表單)\d*$/i

type PeopleColumns = NonNullable<ReturnType<typeof detectHeader>>
type PeopleSheet = { sheet: SheetRows; headerIndex: number; columns: PeopleColumns; zone: string }

/** 套用一個工作表的匯入結果：新的人接在後面，已經在名單裡的人換上合併後的分區 */
function mergePeople(current: readonly Person[], result: ReturnType<typeof parsePeopleRows>): Person[] {
  const updated = current.map((person) => {
    const zones = result.zones.get(person.id)
    if (!zones) return person
    const { id, name, dept } = person
    return zones.length ? { id, name, dept, zones } : { id, name, dept }
  })
  return [...updated, ...result.people]
}

/** 工作表名稱當成分區名稱；含有分隔符號的名稱之後會被拆成兩個分區，不能用 */
function sheetZone(name: string): { zone: string; problem?: string; note?: string } {
  if (UNZONED_SHEETS.has(sheetKey(name)) || DEFAULT_SHEET_NAME.test(name.trim())) return { zone: NO_ZONE }
  const zone = normalizeZone(name)
  const parts = parseZones(zone)
  if (parts.length !== 1 || parts[0] !== zone) {
    return { zone, problem: `工作表「${name}」的名稱不能當成分區名稱（不能含有「、，, ; | /」這些符號），請把工作表改名後再匯入` }
  }
  return zone === name.trim() ? { zone } : { zone, note: `工作表「${name}」的名稱太長，分區名稱只取前面的「${zone}」` }
}

/** 哪些工作表是名單、各自的欄位與分區；照活頁簿裡的順序 */
function readPeopleSheets(sheets: readonly SheetRows[], spelling: Spelling): { found: PeopleSheet[]; warnings: string[] } | string {
  const found: PeopleSheet[] = []
  const warnings: string[] = []
  for (const sheet of sheets) {
    if (!hasContent(sheet)) continue
    // 「序號」不當成工號：每個工作表各自從 1 編號時，會把不同的人當成工號重複
    const header = findHeader(sheet, (row) => detectHeader(row, { minHits: 1, strictId: true }))
    if (!header) {
      warnings.push(`「${sheet.name}」工作表的前幾列找不到「姓名」欄，這個工作表沒有匯入`)
      continue
    }
    const { zone, problem, note } = sheetZone(sheet.name)
    if (problem) return problem
    if (note) warnings.push(note)
    found.push({ sheet, headerIndex: header.index, columns: header.columns, zone: zone && spelling.of(zone) })
  }
  return { found, warnings }
}

/** 欄位順序不限：排成固定的「姓名、部門、工號、分區」；分區欄裡的「未分區」代表沒有分區 */
function canonicalRows({ sheet, headerIndex, columns }: PeopleSheet): string[][] {
  const pick = (row: readonly string[], index: number) => (index >= 0 ? (row[index] ?? '') : '')
  const zones = (cell: string) => parseZones(cell).filter((zone) => !isUnzonedWord(zone)).join('、')
  return sheet.rows
    .slice(headerIndex + 1)
    .map((row) => [pick(row, columns.name), pick(row, columns.dept), pick(row, columns.id), zones(pick(row, columns.zone))])
}

/** 資訊多的工作表先合併：先有工號、再有部門的人，之後只寫姓名的那一列才對得上同一個人 */
const sheetRank = ({ columns }: PeopleSheet) => (columns.id >= 0 ? 0 : columns.dept >= 0 ? 1 : 2)

/**
 * @param limit 名單人數上限；超過就停，不會把整份處理完才說太多
 * @returns 名單、名單設定與要提醒的事；錯誤訊息（整份不能匯入）；或 null（檔案裡沒有名單工作表）
 */
export function planPeople(sheets: readonly SheetRows[], spelling: Spelling, limit: number): PeoplePart | string | null {
  const read = readPeopleSheets(sheets, spelling)
  if (typeof read === 'string') return read
  const { found, warnings } = read
  if (!found.length) return warnings.length ? { people: [], roster: { hasId: false, hasDept: false, zones: [] }, warnings } : null

  let people: Person[] = []
  for (const item of [...found].sort((a, b) => sheetRank(a) - sheetRank(b))) {
    const fields = { id: item.columns.id >= 0, dept: item.columns.dept >= 0 }
    const rows = [['姓名', '部門', '工號', '分區'], ...canonicalRows(item)]
    const result = parsePeopleRows(rows, people, { zone: item.zone, fields, knownZones: spelling.all() })
    people = mergePeople(people, result)
    if (people.length > limit) return `名單超過人數上限，最多 ${limit} 人`
    for (const person of result.people) zonesOf(person).forEach(spelling.of)
    for (const zones of result.zones.values()) zones.forEach(spelling.of)
    if (result.conflicts.length) {
      warnings.push(`「${item.sheet.name}」工作表有工號相同但姓名不同的人，沒有匯入：${listSome(result.conflicts)}`)
    }
    if (result.ambiguous.length) {
      warnings.push(`「${item.sheet.name}」工作表有分不出是誰的同名人員（沒有工號），沒有匯入：${listSome(result.ambiguous)}`)
    }
  }

  // 分區清單照活頁簿裡工作表的順序，其餘（「分區」欄裡寫的）照出現的順序接在後面
  const zones = [...new Set([...found.map((item) => item.zone).filter(Boolean), ...people.flatMap((p) => zonesOf(p))])]
  const roster = { hasId: found.some((item) => item.columns.id >= 0), hasDept: found.some((item) => item.columns.dept >= 0), zones }
  return { people, roster, warnings }
}
