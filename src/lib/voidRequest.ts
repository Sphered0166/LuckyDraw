/**
 * 作廢中獎記錄。
 * 有後端時交給伺服器：它只動指定的那幾筆，這台的畫面即使慢一步，也不會蓋掉別台剛抽出的得主。
 * 沒有後端的離線模式才直接改本機資料。
 */

import { postVoid } from './api'
import { flushPersistenceNow, reloadFromSource, useStorage } from './persist'
import type { VoidOptions } from './voidPlan'
import { useLive } from '../store/live'
import { followBatch, useStore } from '../store/useStore'
import type { WinRecord } from '../store/types'

export type VoidRequest = VoidOptions & {
  /** 接力抽獎的場次已經抽完時重新開啟，讓下一位接著抽 */
  redraw?: boolean
}

/** done：實際作廢的記錄 */
export type VoidOutcome = { ok: true; done: WinRecord[]; removedPeople: number } | { ok: false; reason: string }

export async function requestVoid(ids: readonly string[], request: VoidRequest = {}): Promise<VoidOutcome> {
  if (useLive.getState().snapshot.phase === 'rolling') return { ok: false, reason: '抽獎進行中，請先停止再作廢' }
  /** 作廢前的資料，用來判斷本輪人數是不是手動調過的 */
  const before = useStore.getState()
  const known = before.records.filter((r) => ids.includes(r.id))
  let done = known
  let removedPeople = 0

  if (useStorage.getState().mode === 'json') {
    await flushPersistenceNow() // 名單或獎項剛改過時先存好，伺服器才是照最新的資料作廢
    const res = await postVoid({ ids: [...ids], removePeople: request.removePeople === true, redraw: request.redraw === true })
    if (res.error) {
      // 別台可能已經作廢，或伺服器做完了只是回應沒送到：把畫面更新成現在的資料，讓人看得出結果
      await reloadFromSource().catch(() => {})
      return { ok: false, reason: res.error }
    }
    done = known.filter((r) => res.voided?.includes(r.id))
    removedPeople = res.removedPeople ?? 0
    await reloadFromSource()
    // 和離線模式一致：名額退回之後，本輪人數原本跟著名額的繼續跟著，手動調過的不動（之後由自動存檔送出）。
    // 這台還沒讀到作廢後的資料、或期間換了獎項時先不算，免得照舊資料算出錯的人數
    const now = useStore.getState()
    const voidedIds = new Set(done.map((r) => r.id))
    const upToDate = !now.records.some((r) => voidedIds.has(r.id)) && now.selectedPrizeId === before.selectedPrizeId
    if (upToDate) now.setBatch(followBatch({ ...before, batch: now.batch }, now))
  } else {
    const res = useStore.getState().voidRecords(ids, request)
    if (!res.ok) return res
    removedPeople = res.removedPeople
  }

  // 大螢幕還停在這一輪的揭曉畫面：回到待機，不再顯示已作廢的人
  const live = useLive.getState()
  if (live.snapshot.phase === 'done' && done.some((r) => r.round === live.snapshot.roundId)) live.resetLive()
  return { ok: true, done, removedPeople }
}
