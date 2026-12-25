/**
 * 名單設定：這次活動的名單有哪些欄位（工號、部門可以沒有）、事先設定了哪些分區，
 * 以及單筆新增人員時的檢查。匯入整份名單的規則在 csv.ts。
 */

import type { EventFlow, LotteryData, Person, Prize, RosterSettings } from '../store/types'
import { listZones, nameKey, normalizeZone, parseZones, zonesOf } from './zones.ts'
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

export type ZoneNameCheck = { ok: true; zone: string } | { ok: false; reason: string }

/** 分區名稱能不能用。taken 是其他分區的名稱，比對時忽略大小寫、全半形與空白 */
export function checkZoneName(name: string, taken: readonly string[]): ZoneNameCheck {
  const zone = normalizeZone(name)
  if (!zone) return { ok: false, reason: '請輸入分區名稱' }
  // 這些符號在匯入檔與名單裡是「多個分區」的分隔，含在名稱裡會被拆成兩個分區
  const parts = parseZones(zone)
  if (parts.length !== 1 || parts[0] !== zone) return { ok: false, reason: '分區名稱不能含有「、，, ; | /」這些符號' }
  if (taken.some((z) => nameKey(z) === nameKey(zone))) return { ok: false, reason: `已經有「${zone}」這個分區` }
  return { ok: true, zone }
}

/** 改名前的檢查：要改的分區必須存在，新名稱不能和別的分區相同。通過時回傳整理過的新名稱 */
export function planZoneRename(data: Pick<LotteryData, 'people' | 'prizes' | 'roster'>, from: string, name: string): ZoneNameCheck {
  const all = listZones(data.people, data.prizes, data.roster.zones)
  if (!from || !all.includes(from)) return { ok: false, reason: `找不到「${from}」這個分區` }
  return checkZoneName(name, all.filter((zone) => zone !== from))
}

/** 一串分區名稱裡的舊名稱換成新的，位置不變 */
export function renamedZones(zones: readonly string[], from: string, to: string): string[] {
  return [...new Set(zones.map((zone) => (zone === from ? to : zone)))]
}

/** 內容沒有變動時回傳原陣列，不會觸發多餘的存檔 */
function mapChanged<T>(list: readonly T[], change: (item: T) => T): T[] {
  const next = list.map(change)
  return next.some((item, i) => item !== list[i]) ? next : (list as T[])
}

export type ZoneScope = Pick<LotteryData, 'people' | 'prizes' | 'roster' | 'flow'>

/** 分區改名：名單、獎項的限定分區、分區清單與接力環節一起換成新名稱，位置不變 */
export function renameZoneIn(data: ZoneScope, from: string, to: string): ZoneScope {
  const renamed = (zones: readonly string[]) => renamedZones(zones, from, to)
  const steps = mapChanged(data.flow.steps, (step) =>
    step.kind === 'relay' && step.relay?.zone === from ? { ...step, relay: { ...step.relay, zone: to } } : step,
  )
  return {
    people: mapChanged(data.people, (p) => (zonesOf(p).includes(from) ? { ...p, zones: renamed(zonesOf(p)) } : p)),
    prizes: mapChanged(data.prizes, (p) => (p.zones?.includes(from) ? { ...p, zones: renamed(p.zones) } : p)),
    roster: { ...data.roster, zones: data.roster.zones.includes(from) ? renamed(data.roster.zones) : [...data.roster.zones, to] },
    flow: steps === data.flow.steps ? data.flow : { ...data.flow, steps },
  }
}

/**
 * 還沒抽完（進行中或暫停中）而且用到這個分區的接力場次名稱。
 * 場次是照分區名稱找人的，這時改名或刪除會讓它找不到人。
 */
export function openRelayUsing(
  zone: string,
  sessions: readonly { title: string; step: string; zone?: string | null }[],
): string | null {
  return sessions.find((session) => session.step !== 'finished' && session.zone === zone)?.title ?? null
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

/**
 * 修改視窗送出的內容：只帶自己改過的欄位，其他欄位用這個人現在的資料。
 * 視窗開著的期間別的視窗可能改了同一個人，整份送出會把人家剛改的蓋回去。
 * @param opened 打開視窗時的資料；now 是現在名單上的資料
 */
export function mergeEdit(opened: Person, form: Required<Pick<PersonInput, 'name' | 'dept' | 'id'>>, now: Person): PersonInput {
  const pick = (key: 'name' | 'dept' | 'id') => (form[key] !== opened[key] ? form[key] : now[key])
  return { name: pick('name'), dept: pick('dept'), id: pick('id') }
}

/**
 * 改工號前要先確認沒有接力抽獎的場次：場次的排隊順序、跳過名單、台上的人都是照工號記的，
 * 改了工號，他會重新排到最後、跳過的人又被抽到。回傳不能改的原因；可以改時回傳 null。
 * @param sessions 伺服器上的場次；null 代表問不到
 */
export function relayBlocksIdChange(sessions: readonly { title: string }[] | null): string | null {
  if (sessions === null) return '連不到抽獎服務，沒辦法確認接力抽獎的進度，工號先不要改'
  if (!sessions.length) return null
  const titles = sessions.map((s) => s.title).join('、')
  // 抽完的場次也算：補了獎品或作廢記錄之後還能接著抽，所以不是「等它結束」就可以改
  return `接力抽獎「${titles}」是照工號排隊的（抽完的場次也還能接著抽），現在改工號會讓他重新排隊或被重複抽到。請先到「接力抽獎」頁清除這些場次的進度再改`
}

/**
 * 修改名單裡的一個人（姓名、部門、工號打錯時）。分區不在這裡改。
 * 沒勾選的欄位維持原樣；工號留白就沿用原本的。
 * @param idLocked 這個人已有中獎記錄：記錄是照工號認人的，工號不能改
 */
export function editPerson(
  current: Person,
  input: PersonInput,
  people: readonly Person[],
  roster: Pick<RosterSettings, 'hasId' | 'hasDept'>,
  idLocked = false,
): PersonResult {
  const others = people.filter((p) => p.id !== current.id)
  const name = (input.name ?? '').trim().slice(0, MAX_NAME_LENGTH)
  const dept = roster.hasDept ? (input.dept ?? '').trim().slice(0, MAX_DEPT_LENGTH) : current.dept
  const id = (roster.hasId && (input.id ?? '').trim().slice(0, MAX_ID_LENGTH)) || current.id
  if (!name) return { ok: false, reason: '請輸入姓名' }

  if (id !== current.id) {
    if (idLocked) return { ok: false, reason: `「${current.name}」已有中獎記錄，工號不能改；要改請先到「中獎記錄」把他的記錄作廢` }
    const taken = others.find((p) => p.id === id)
    if (taken) return { ok: false, reason: `工號 ${id} 已經是「${taken.name}」` }
  }
  // 改完會不會變成和別人是同一個人：判斷方式和新增時一樣。原本就同名的不擋，只擋這次改出來的
  const moved = id !== current.id || nameKey(name) !== nameKey(current.name) || nameKey(dept) !== nameKey(current.dept)
  if (moved && roster.hasId) {
    const same = others.find((p) => looseId(p.id) === looseId(id) && nameKey(p.name) === nameKey(name))
    if (same) return { ok: false, reason: `名單裡已經有「${same.name}」（工號 ${same.id}）` }
  }
  if (moved && !roster.hasId) {
    const same = others.find((p) => nameKey(p.name) === nameKey(name) && (!roster.hasDept || nameKey(p.dept) === nameKey(dept)))
    if (same) {
      const who = roster.hasDept && same.dept ? `${same.name}（${same.dept}）` : same.name
      return { ok: false, reason: `名單裡已經有「${who}」。若是另一位同名的人，請${roster.hasDept ? '填上不同的部門，或' : ''}在姓名後加註區分` }
    }
  }
  return { ok: true, person: { ...current, id, name, dept } }
}
