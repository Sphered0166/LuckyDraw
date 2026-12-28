/**
 * 抽獎池：現在可以抽某個獎項的人。抽獎、大螢幕滾動名單與畫面上的人數都用這一份。
 */

import type { Person, Prize, WinRecord } from '../store/types'
import { eligiblePeople } from './zones.ts'

/** 每個人中了幾次；傳 prizeId 只算那個獎項 */
export function winCountMap(records: readonly WinRecord[], prizeId?: string): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of records) {
    if (prizeId === undefined || r.prizeId === prizeId) map.set(r.person.id, (map.get(r.person.id) ?? 0) + 1)
  }
  return map
}

/**
 * 分區符合該獎項、且中獎次數未達上限的人；prize 傳 null 代表不限獎項，只用於統計。
 *
 * 同一個獎項分幾輪抽時，抽過這個獎的人先不再參加，不論每人可以中幾次——
 * 「每人最多中獎次數」是給不同獎項用的。所有能抽的人都拿過一次、獎品還有剩，才開始第二次。
 */
export function prizePool(
  people: readonly Person[],
  records: readonly WinRecord[],
  maxWinsPerPerson: number,
  prize: Prize | null | undefined,
): Person[] {
  const limit = Math.max(1, maxWinsPerPerson)
  const total = winCountMap(records)
  const open = eligiblePeople(people, prize).filter((p) => (total.get(p.id) ?? 0) < limit)
  if (!prize || limit === 1) return open
  const own = winCountMap(records, prize.id)
  if (!own.size) return open
  const least = open.reduce((min, p) => Math.min(min, own.get(p.id) ?? 0), Infinity)
  return open.filter((p) => (own.get(p.id) ?? 0) === least)
}
