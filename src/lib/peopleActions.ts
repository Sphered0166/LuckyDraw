/**
 * 名單頁按鈕背後的流程：什麼時候要先確認、什麼情況直接擋下、改工號前要向伺服器確認什麼。
 * 確認框、提示訊息與資料的讀寫都由呼叫的頁面傳進來，這裡只決定步驟，方便單獨測試。
 */

import type { Person, RosterSettings, WinRecord } from '../store/types'
import { isSamplePerson } from './sampleRoster.ts'
import { mergeEdit, relayBlocksIdChange, type PersonInput, type PersonResult } from './roster.ts'

/** 頁面上的確認框與提示 */
export type PageTools = {
  ask: (options: { title: string; message: string; confirmText?: string; danger?: boolean }) => Promise<boolean>
  info: (text: string) => void
  error: (text: string) => void
}

/** 載入示範名單：名單裡已經有人時先確認，免得示範資料混進正式名單。回傳有沒有載入 */
export async function addDemoPeople(count: number, load: () => void, { ask, info }: PageTools): Promise<boolean> {
  const ok = !count || await ask({
    title: '加入 300 位示範資料？',
    message: `示範資料會加在目前的 ${count} 人後面，只是讓你試用；正式抽獎前要記得移除，否則會被抽到。`,
    confirmText: '加入示範資料',
  })
  if (!ok) return false
  load()
  info('已追加 300 位示範資料')
  return true
}

/**
 * 一鍵刪除示範名單，不必先去清中獎記錄：試抽時中過獎的示範人員，記錄一併作廢、名額退回。
 * 正式人員與他們的中獎記錄都不動。只有要作廢記錄時才先確認——沒中獎的示範資料隨時可以再載入。
 * 回傳實際刪除幾位
 */
export async function removeDemoPeople(
  { people, records, voidWins, removePeople }: {
    people: readonly Person[]
    records: readonly WinRecord[]
    /** 作廢記錄並把這些人移出名單 */
    voidWins: (recordIds: readonly string[]) => Promise<{ ok: true; removedPeople: number } | { ok: false; reason: string }>
    removePeople: (ids: readonly string[]) => number
  },
  { ask, info, error }: PageTools,
): Promise<number> {
  const samples = people.filter(isSamplePerson)
  if (!samples.length) {
    info('名單裡沒有示範資料')
    return 0
  }
  const ids = new Set(samples.map((p) => p.id))
  const wins = records.filter((r) => ids.has(r.person.id))
  let removed = 0
  if (wins.length) {
    const winners = new Set(wins.map((r) => r.person.id)).size
    const ok = await ask({
      title: `刪除 ${samples.length} 位示範資料？`,
      message: `其中 ${winners} 位在試抽時中過獎，他們的 ${wins.length} 筆中獎記錄會一併作廢，獎品名額退回。正式人員和他們的中獎記錄不受影響。`,
      confirmText: '刪除示範名單',
      danger: true,
    })
    if (!ok) return 0
    const res = await voidWins(wins.map((r) => r.id))
    if (!res.ok) {
      error(res.reason)
      return 0
    }
    removed = res.removedPeople
  }
  removed += removePeople([...ids])
  if (removed < samples.length) error(`已刪除 ${removed} 位示範資料，還有 ${samples.length - removed} 位沒有刪除，請再按一次`)
  else info(`已刪除 ${removed} 位示範資料${wins.length ? `，作廢 ${wins.length} 筆試抽的中獎記錄` : ''}`)
  return removed
}

/**
 * 把一個人移出名單：已有中獎記錄的人不能移（要先作廢記錄），其他人先確認。回傳有沒有移除
 * @param won 這個人有沒有中獎記錄
 */
export async function removeOnePerson(
  person: Person,
  { roster, won, remove }: { roster: Pick<RosterSettings, 'hasId' | 'hasDept'>; won: boolean; remove: (id: string) => { ok: boolean; reason?: string } },
  { ask, error }: PageTools,
): Promise<boolean> {
  if (won) {
    error('該成員已有中獎記錄，請先到「中獎記錄」把他的記錄作廢')
    return false
  }
  const who = [person.name, roster.hasDept && person.dept, roster.hasId && person.id].filter(Boolean).join(' · ')
  const ok = await ask({ title: `把「${person.name}」移出名單？`, message: `${who} 之後不會再被抽到。移錯了可以用「單筆新增」加回來。`, confirmText: '移出名單', danger: true })
  if (!ok) return false
  const res = remove(person.id)
  if (!res.ok) error(res.reason ?? '移除失敗')
  return res.ok
}

/**
 * 一次移除列表上的人（篩選或搜尋之後）：已中獎的人保留。回傳實際移除幾位
 * @param listed  目前列表上的人
 * @param winners 有中獎記錄的人（工號）
 */
export async function removeListedPeople(
  listed: readonly Person[],
  winners: ReadonlySet<string>,
  removePeople: (ids: readonly string[]) => number,
  { ask, info }: PageTools,
): Promise<number> {
  const removable = listed.filter((p) => !winners.has(p.id))
  if (!removable.length) return 0
  const kept = listed.length - removable.length
  const ok = await ask({
    title: `移除下方的 ${removable.length} 人？`,
    message: `目前列表中的 ${removable.length} 人會移出名單${kept ? `，已中獎的 ${kept} 人保留` : ''}。此操作無法復原，建議先按「匯出名單」留一份。`,
    confirmText: '確認移除',
    danger: true,
  })
  if (!ok) return 0
  const removed = removePeople(removable.map((p) => p.id))
  info(`已移除 ${removed} 人`)
  return removed
}

/** 修改視窗送出時用到的外部動作 */
export type EditSources = {
  /** 名單有沒有工號欄 */
  hasId: boolean
  /** 資料存在電腦的抽獎服務上（不是只存在這個瀏覽器） */
  online: boolean
  /** 向伺服器拿最新的名單與中獎記錄 */
  reload: () => Promise<void>
  /** 伺服器上的接力場次；問不到時是 null */
  relaySessions: () => Promise<readonly { title: string }[] | null>
  /** 這個人現在在名單上的資料 */
  personNow: (id: string) => Person | undefined
  update: (id: string, input: PersonInput) => PersonResult
}

/**
 * 送出修改。改工號前要先向伺服器確認：中獎記錄與接力場次都是照工號認人的，
 * 所以先拿到最新的中獎記錄（別台可能剛抽出他），再確認沒有場次在排隊。
 * @param opened 打開視窗時的資料，用來分辨哪些欄位是自己改的
 */
export async function submitPersonEdit(
  opened: Person,
  form: Required<Pick<PersonInput, 'name' | 'dept' | 'id'>>,
  { hasId, online, reload, relaySessions, personNow, update }: EditSources,
): Promise<PersonResult> {
  const newId = hasId && form.id.trim() !== '' && form.id.trim() !== opened.id
  if (newId && online) {
    await reload()
    const blocked = relayBlocksIdChange(await relaySessions())
    if (blocked) return { ok: false, reason: blocked }
  }
  return update(opened.id, mergeEdit(opened, form, personNow(opened.id) ?? opened))
}
