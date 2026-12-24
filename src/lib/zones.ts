/**
 * 名單分區與獎項的對應：一個人可以同時屬於多個分區（也可以都不屬於），
 * 每個獎項可限定哪些分區能參加。獎項沒有設定 zones 就是「不分區」：所有分區合併，每人只算一次。
 */

import type { Person, Prize } from '../store/types'

/** 不屬於任何分區的人用空字串表示，獎項的 zones 也可以包含它 */
export const NO_ZONE = ''
export const MAX_ZONE_LENGTH = 20

export function normalizeZone(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, MAX_ZONE_LENGTH) : NO_ZONE
}

/** 一格可以寫多個分區，例如「資深、主管」 */
export function parseZones(text: string): string[] {
  return [...new Set(text.split(/[、，,;；|/／\n]/).map(normalizeZone).filter(Boolean))]
}

export function zonesOf(person: Pick<Person, 'zones'>): readonly string[] {
  return Array.isArray(person.zones) ? person.zones : []
}

export function inZone(person: Pick<Person, 'zones'>, zone: string): boolean {
  const zones = zonesOf(person)
  return zone === NO_ZONE ? zones.length === 0 : zones.includes(zone)
}

export function zoneLabel(zone: string): string {
  return zone || '未分區'
}

export function normalizePrizeZones(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const zones = [...new Set(raw.filter((z) => typeof z === 'string').map(normalizeZone))]
  return zones.length ? zones : undefined
}

/** 這個獎項開放參加的人；屬於多個符合分區的人也只出現一次，中獎機會不會加倍 */
export function eligiblePeople(people: readonly Person[], prize: Pick<Prize, 'zones'> | null | undefined): Person[] {
  const allowed = prize?.zones
  if (!allowed?.length) return people as Person[]
  return people.filter((p) => allowed.some((zone) => inZone(p, zone)))
}

/**
 * 所有分區：事先設定的排最前面，其餘依名單中出現的順序；未分區排最後。
 * 獎項指定過、但目前名單裡沒有人的分區也要列出，否則設定看起來會憑空消失。
 */
export function listZones(
  people: readonly Person[],
  prizes: readonly Pick<Prize, 'zones'>[],
  defined: readonly string[] = [],
): string[] {
  const zones = new Set<string>(defined.filter(Boolean))
  for (const p of people) {
    const own = zonesOf(p)
    if (own.length) own.forEach((z) => zones.add(z))
    else zones.add(NO_ZONE)
  }
  for (const p of prizes) for (const z of p.zones ?? []) zones.add(z)
  const hasNone = zones.delete(NO_ZONE)
  return hasNone ? [...zones, NO_ZONE] : [...zones]
}

/**
 * 勾選／取消某獎項的一個分區。全部勾選時回到「不分區」（之後新增的分區也自動可參加）。
 * 回傳 null 代表會變成沒有任何人能抽，不允許。
 */
export function togglePrizeZone(prize: Pick<Prize, 'zones'>, zone: string, all: readonly string[]): string[] | undefined | null {
  const current = prize.zones ?? all
  const next = current.includes(zone) ? current.filter((z) => z !== zone) : [...current, zone]
  if (!next.length) return null
  return all.every((z) => next.includes(z)) ? undefined : next
}

/**
 * 名單篩選選的分區還算不算數：分區被刪掉就當作沒選。
 * 「未分區」永遠算數——最後一位未分區的人被分好之後清單應該是空的，
 * 不能自己跳回「全部」，否則接下來的批次變更會套到整份名單。
 */
export function activeZoneFilter(filter: string | null, zones: readonly string[]): string | null {
  return filter !== null && (filter === NO_ZONE || zones.includes(filter)) ? filter : null
}

export type ZoneEdit = 'add' | 'only' | 'remove'

export function editZones(person: Pick<Person, 'zones'>, zone: string, mode: ZoneEdit): string[] {
  if (mode === 'only') return zone ? [zone] : []
  const others = zonesOf(person).filter((z) => z !== zone)
  return mode === 'add' && zone ? [...others, zone] : others
}

/** 姓名比對用：忽略全形半形、大小寫與空白 */
export const nameKey = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toUpperCase()

/**
 * 姓名與部門都相同、工號卻不同的人：可能是同一人被加了兩次，也可能真的同名，要由人判斷。
 * 名單沒有部門欄時（byDept = false）只看姓名，和匯入、單筆新增的判斷一致。
 */
export function suspectedDuplicates(people: readonly Person[], byDept = true): Set<string> {
  const groups = new Map<string, string[]>()
  for (const p of people) {
    const key = `${nameKey(p.name)}|${byDept ? nameKey(p.dept) : ''}`
    const ids = groups.get(key)
    if (ids) ids.push(p.id)
    else groups.set(key, [p.id])
  }
  return new Set([...groups.values()].filter((ids) => ids.length > 1).flat())
}
