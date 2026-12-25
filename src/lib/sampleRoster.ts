/**
 * 示範名單：第一次開啟（server/defaults.js）與「恢復初始狀態」「載入示範名單」會放進示範資料讓人試用。
 * 匯入正式名單時要認得出來並移除——留著會被抽到，工號相同時正式名單還會被當成「工號相同但姓名不同」而匯不進來。
 */

import type { Person, WinRecord } from '../store/types'
import { demoPeople } from './csv.ts'

/** 伺服器第一次開啟時放進去的 12 人；內容要和 server/defaults.js 的 defaultPeople 一致（有測試檢查） */
export const SAMPLE_STARTERS: readonly Person[] = [
  ['陳子涵', '市場部', '0001'],
  ['林子涵', '研發部', '0002'],
  ['王子涵', '行政部', '0003'],
  ['李子涵', '營運部', '0004'],
  ['張子涵', '銷售部', '0005'],
  ['劉嘉怡', '市場部', '0006'],
  ['黃宇軒', '研發部', '0007'],
  ['吳雨桐', '行政部', '0008'],
  ['周浩然', '營運部', '0009'],
  ['徐思遠', '銷售部', '0010'],
  ['孫欣悅', '市場部', '0011'],
  ['胡一諾', '研發部', '0012'],
].map(([name, dept, id]) => ({ id, name, dept }))

const keyOf = (p: Pick<Person, 'id' | 'name' | 'dept'>) => `${p.id}|${p.name}|${p.dept}`

let sampleKeys: Set<string> | null = null

/** 工號、姓名、部門都和示範名單裡的某一筆相同才算；正式名單的人只是工號相同不算 */
export function isSamplePerson(person: Pick<Person, 'id' | 'name' | 'dept'>): boolean {
  sampleKeys ??= new Set([...SAMPLE_STARTERS, ...demoPeople(300)].map(keyOf))
  return sampleKeys.has(keyOf(person))
}

const winnersOf = (records: readonly WinRecord[]) => new Set(records.map((r) => r.person.id))

/** 可以直接移除的示範資料；已有中獎記錄的要留著，否則中獎記錄對不上名單 */
export function removableSamples(people: readonly Person[], records: readonly WinRecord[]): Person[] {
  const winners = winnersOf(records)
  return people.filter((p) => isSamplePerson(p) && !winners.has(p.id))
}

/**
 * 匯入名單前怎麼處理目前的名單：
 * keep 保留，新的人加在後面；samples 先移除示範資料；replace 整份換掉。已中獎的人一律留著。
 */
export type ImportMode = 'keep' | 'samples' | 'replace'

/** base：匯入時用來比對是不是同一個人的名單；removed：匯入時要移除的人 */
export function rosterBeforeImport(
  people: readonly Person[],
  records: readonly WinRecord[],
  mode: ImportMode,
): { base: Person[]; removed: Person[] } {
  if (mode === 'keep') return { base: [...people], removed: [] }
  const winners = winnersOf(records)
  const leaves = (p: Person) => !winners.has(p.id) && (mode === 'replace' || isSamplePerson(p))
  return { base: people.filter((p) => !leaves(p)), removed: people.filter(leaves) }
}


/**
 * 匯入之後真正要移除的人。
 * 這份名單一個人都沒匯進來（例如每一列都有問題）時不動原本的名單，免得只剩下空的。
 */
export function leavingAfterImport(removed: readonly Person[], imported: { added: number; merged: number }): Person[] {
  return imported.added + imported.merged > 0 ? [...removed] : []
}
