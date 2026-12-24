/**
 * 名單設定：這次活動的名單有哪些欄位（工號、部門可以沒有）、事先設定了哪些分區，
 * 以及單筆新增人員時的檢查。匯入整份名單的規則在 csv.ts。
 */

import type { EventFlow, Person, Prize, RosterSettings } from '../store/types'
import { nameKey, normalizeZone, zonesOf } from './zones.ts'
import { shortId } from './random.ts'

export const DEFAULT_ROSTER: RosterSettings = { hasId: true, hasDept: true, zones: [] }

export const MAX_NAME_LENGTH = 30
export const MAX_DEPT_LENGTH = 40
export const MAX_ID_LENGTH = 60

export type RosterColumn = 'name' | 'dept' | 'id'
export const COLUMN_LABELS: Record<RosterColumn, string> = { name: '姓名', dept: '部門', id: '工號' }

const uniqueZones = (list: readonly unknown[]) => [...new Set(list.map(normalizeZone).filter(Boolean))]

/** 舊資料沒有這項設定：工號與部門都算有，沒有事先設定的分區 */
export function normalizeRoster(raw: unknown): RosterSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof RosterSettings, unknown>>
  return {
    hasId: input.hasId !== false,
    hasDept: input.hasDept !== false,
    zones: Array.isArray(input.zones) ? uniqueZones(input.zones) : [],
  }
}

/** 內容相同就沿用原物件，畫面不必為了一次沒有變化的同步重畫 */
export function mergeRoster(current: RosterSettings, raw: unknown): RosterSettings {
  const next = normalizeRoster(raw)
  const same =
    next.hasId === current.hasId &&
    next.hasDept === current.hasDept &&
    next.zones.length === current.zones.length &&
    next.zones.every((zone, i) => zone === current.zones[i])
  return same ? current : next
}

/** 名單的欄位，也是匯入時沒有表頭的欄位順序 */
export function rosterColumns(roster: Pick<RosterSettings, 'hasId' | 'hasDept'>): RosterColumn[] {
  return ['name', ...(roster.hasDept ? (['dept'] as const) : []), ...(roster.hasId ? (['id'] as const) : [])]
}

/** 名單裡有人用到、但還沒記進分區清單的分區一併記下；沒有新的就回傳原物件 */
export function adoptZones(roster: RosterSettings, people: readonly Person[]): RosterSettings {
  const known = new Set(roster.zones)
  const extra = uniqueZones(people.flatMap((p) => zonesOf(p))).filter((zone) => !known.has(zone))
  return extra.length ? { ...roster, zones: [...roster.zones, ...extra] } : roster
}

export type ZoneUsage = {
  /** 屬於這個分區的人數 */
  people: number
  /** 限定這個分區才能抽的獎項名稱 */
  prizes: string[]
  /** 指定這個分區的接力環節名稱 */
  relays: string[]
}

export function zoneUsage(
  zone: string,
  data: { people: readonly Person[]; prizes: readonly Prize[]; flow?: Pick<EventFlow, 'steps'> },
): ZoneUsage {
  return {
    people: data.people.filter((p) => zonesOf(p).includes(zone)).length,
    prizes: data.prizes.filter((p) => p.zones?.includes(zone)).map((p) => p.name),
    relays: (data.flow?.steps ?? [])
      .filter((step) => step.kind === 'relay' && step.relay?.zone === zone)
      .map((step) => step.title || '接力抽獎'),
  }
}

export type PersonInput = { name: string; dept?: string; id?: string; zones?: readonly string[] }
export type PersonResult = { ok: true; person: Person } | { ok: false; reason: string }

const looseId = (id: string) => nameKey(id).replace(/^0+(?=\d+$)/, '')

/**
 * 單筆新增的人員。判斷「是不是已經在名單裡」與匯入整份名單一致：
 * 有工號比對工號，沒有工號比對姓名與部門；沒勾選的欄位不讀也不存。
 */
export function buildPerson(
  input: PersonInput,
  existing: readonly Person[],
  roster: Pick<RosterSettings, 'hasId' | 'hasDept'>,
  makeId: () => string = shortId,
): PersonResult {
  const name = (input.name ?? '').trim().slice(0, MAX_NAME_LENGTH)
  const dept = roster.hasDept ? (input.dept ?? '').trim().slice(0, MAX_DEPT_LENGTH) : ''
  const id = roster.hasId ? (input.id ?? '').trim().slice(0, MAX_ID_LENGTH) : ''
  if (!name) return { ok: false, reason: '請輸入姓名' }

  if (id) {
    const taken = existing.find((p) => p.id === id)
    if (taken) return { ok: false, reason: `工號 ${id} 已經是「${taken.name}」` }
    const same = existing.find((p) => looseId(p.id) === looseId(id) && nameKey(p.name) === nameKey(name))
    if (same) return { ok: false, reason: `名單裡已經有「${same.name}」（工號 ${same.id}）` }
  } else {
    // 名單沒有部門欄時只看姓名：名單中的人即使原本帶著部門，也無從分辨
    const same = existing.find((p) => nameKey(p.name) === nameKey(name) && (!roster.hasDept || nameKey(p.dept) === nameKey(dept)))
    if (same) {
      const how = roster.hasId ? '請填上工號' : roster.hasDept ? '請填上不同的部門，或在姓名後加註' : '請在姓名後加註'
      const who = roster.hasDept && same.dept ? `${same.name}（${same.dept}）` : same.name
      return { ok: false, reason: `名單裡已經有「${who}」。若是另一位同名的人，${how}區分` }
    }
  }

  const zones = uniqueZones(input.zones ?? [])
  return { ok: true, person: { id: id || makeId(), name, dept, ...(zones.length ? { zones } : {}) } }
}
