/**
 * 作廢中獎記錄的算法：把指定的記錄移出中獎記錄（獎品名額退回，可以重抽），留在作廢清單備查。
 * 有後端時由伺服器執行（server/void.js，兩邊算法一致）；這一份給沒有後端的離線模式，以及畫面試算用。
 */

import type { LotteryData, Person, VoidedRecord, WinRecord } from '../store/types'

export type VoidOptions = {
  /** 作廢的人一併移出名單，之後不會再被抽到；還有其他中獎記錄的人留著 */
  removePeople?: boolean
}

export type VoidPlan = {
  records: WinRecord[]
  voided: VoidedRecord[]
  people: Person[]
  /** 這次作廢的記錄 */
  done: WinRecord[]
  removedPeople: number
}

/** 回傳作廢之後的資料；沒有任何一筆符合時回傳 null。不改動傳入的資料 */
export function planVoid(
  data: Pick<LotteryData, 'records' | 'voided' | 'people'>,
  ids: readonly string[],
  options: VoidOptions = {},
  now = new Date().toISOString(),
): VoidPlan | null {
  const wanted = new Set(ids)
  const done = data.records.filter((r) => wanted.has(r.id))
  if (!done.length) return null
  const records = data.records.filter((r) => !wanted.has(r.id))
  const stillWinner = new Set(records.map((r) => r.person.id))
  const leaving = new Set(options.removePeople ? done.map((r) => r.person.id).filter((id) => !stillWinner.has(id)) : [])
  const people = leaving.size ? data.people.filter((p) => !leaving.has(p.id)) : data.people
  const entries = done.map((r): VoidedRecord => ({ ...r, voidedAt: now, ...(leaving.has(r.person.id) ? { personRemoved: true } : {}) }))
  // 作廢清單裡若已經有同一筆（上次只寫到一半），換成這次的，不重複
  const voided = [...(data.voided ?? []).filter((r) => !wanted.has(r.id)), ...entries]
  return { records, voided, people, done, removedPeople: data.people.length - people.length }
}

/** 和這筆記錄同一輪抽出的所有記錄（含它自己）；誤按時可以整輪一起作廢 */
export function roundMates(records: readonly WinRecord[], id: string): WinRecord[] {
  const round = records.find((r) => r.id === id)?.round
  return round === undefined ? [] : records.filter((r) => r.round === round)
}
