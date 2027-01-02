import { toastError } from '../components/Toast'
import { useLive } from '../store/live'
import { relayAllowsDraw, relaySwitch, useRelay } from '../store/relay'
import type { FlowStep } from '../store/types'
import { useStore } from '../store/useStore'
import { controlPresentation, patchState, setDisplayTarget } from './api'
import { activeFlowStep, nativeDeckOf, nativePageOf, stepOfPrize } from './flow'
import { isUnassignedDraw } from './flowAdvance'
import { flushPersistenceNow, reloadFromSource, useStorage } from './persist'

/**
 * 切換流程環節。電腦後台、手機遙控與大螢幕都走這裡，
 * 「切到哪個獎項」一律等於「切到流程的哪一步」，不會各切各的。
 */

/** PPT 放映狀態：running 為 null 代表這次切換沒有動到 PPT */
export type CueResult = { running: boolean | null; click: { index: number; count: number } | null }

export async function syncFlow() {
  if (useStorage.getState().mode !== 'json') return
  const { flow, selectedPrizeId, batch } = useStore.getState()
  if (!(await patchState({ settings: { flow, selectedPrizeId, batch } }))) throw new Error('大螢幕同步失敗，請檢查本地服務')
}

/** 切到指定環節（null 為離開流程，回到抽獎大螢幕）。回傳 null 代表使用者取消，沒有切換 */
export async function runCue(id: string | null, slideIndex = 0): Promise<CueResult | null> {
  if (useLive.getState().snapshot.phase === 'rolling') throw new Error('請先停止目前抽獎，再切換流程')
  const online = useStorage.getState().mode === 'json'
  // 流程整份存檔：先取得別台裝置剛改好的版本，免得切換時用舊流程蓋掉
  if (online) await reloadFromSource()
  const { flow } = useStore.getState()
  const before = activeFlowStep(flow)
  const next = activeFlowStep({ ...flow, activeStepId: id })
  if (id && !next) throw new Error('這個環節已經不在流程裡，請重新選擇')
  // 環節可能只取了 deck 裡的幾頁，原生放映要按「原始頁碼」跳，不能按本環節的第幾屏
  const beforeDeck = before?.nativePlayback ? nativeDeckOf(before) : null
  const nextDeck = next?.nativePlayback ? nativeDeckOf(next) : null
  if (online) {
    if (!(await relaySwitch(next))) return null
  } else if (next?.kind === 'relay') {
    throw new Error('接力抽獎需要連線到本機服務，請用桌面版開啟')
  }
  // 揭曉態切換時先回到待機，避免畫面停留在上一輪
  if (useLive.getState().snapshot.phase === 'done') useLive.getState().resetLive()
  useStore.getState().activateFlowStep(id, slideIndex)
  await syncFlow()
  const result: CueResult = { running: null, click: null }
  if (!online) return result
  if (beforeDeck && beforeDeck !== nextDeck) {
    // 抽獎/過場只收起放映，保留已開啟的 PPT，回來時沿用原視窗。
    await controlPresentation('pause', beforeDeck)
    result.running = false
  }
  if (next && nextDeck) {
    // start 在已有放映上僅跳頁；判斷檔案來源，不再按環節 ID 關閉重開。
    const status = await controlPresentation('start', nextDeck, nativePageOf(next, slideIndex))
    return { running: status.running, click: { index: status.clickIndex ?? 0, count: status.clickCount ?? 0 } }
  }
  await setDisplayTarget(next?.kind === 'slides' || next?.kind === 'interlude' ? 'slides' : 'stage')
  return result
}

/** 切換失敗時，投影畫面要和流程目前的環節一致 */
export async function recoverDisplay() {
  const step = activeFlowStep(useStore.getState().flow)
  if (useStorage.getState().mode === 'json' && (step?.kind === 'slides' || step?.kind === 'interlude')) {
    await setDisplayTarget('slides').catch(() => {})
  }
}

/**
 * 清空記錄、匯入備份後流程回到起點：原本在放簡報或過場時，投影要跟著回到抽獎大螢幕。
 * 其他環節本來就在大螢幕上，不必切換。先存檔再切，伺服器才不會拿到舊的流程位置。
 * @param before 回到起點之前停在哪一步
 */
export async function returnToStage(before: FlowStep | null) {
  if (useStorage.getState().mode !== 'json' || (before?.kind !== 'slides' && before?.kind !== 'interlude')) return
  await flushPersistenceNow()
  await setDisplayTarget('stage').catch(() => toastError('投影畫面沒有切回抽獎大螢幕，請到「流程編排」重新投放'))
}

let cueing = false

/** 給大螢幕與「選獎項」使用；流程編排與手機的流程分頁另外有 useFlowController */
export async function cueFlowStep(id: string | null, slideIndex = 0): Promise<boolean> {
  if (cueing) return false
  cueing = true
  try {
    return !!(await runCue(id, slideIndex))
  } catch (error) {
    await recoverDisplay()
    toastError(error instanceof Error ? error.message : '切換環節失敗')
    return false
  } finally {
    cueing = false
  }
}

/** 選獎項：排在流程裡就切到那一步，沒排的才單獨選取 */
export async function selectPrize(prizeId: string): Promise<boolean> {
  const { flow } = useStore.getState()
  const step = stepOfPrize(flow, prizeId)
  if (step) return cueFlowStep(step.id)
  const live = useLive.getState()
  if (live.snapshot.phase === 'rolling') return false
  if ((flow.activeStepId || useRelay.getState().view.session) && !(await cueFlowStep(null))) return false
  if (live.snapshot.phase === 'done') live.resetLive()
  useStore.getState().setSelectedPrize(prizeId)
  await flushPersistenceNow()
  return true
}

/**
 * 一般抽獎開始前呼叫，確保用的是流程設定的抽法。
 * 還沒進到該獎項的環節就先切過去；抽法是接力時只切換畫面，由接力的按鈕開始。
 */
export async function prepareDraw(): Promise<boolean> {
  const { flow, selectedPrizeId, batch } = useStore.getState()
  const active = activeFlowStep(flow)
  // 目前的抽獎環節還沒選獎項：不能拿上一個獎項來抽，那樣會跳回它的環節
  if (isUnassignedDraw(active)) {
    toastError('這個環節還沒選擇獎項，請先到「流程編排」設定，或切換到其他環節')
    return false
  }
  const step = active?.kind === 'lottery' && active.prizeId === selectedPrizeId ? null : stepOfPrize(flow, selectedPrizeId)
  if (!step) return relayAllowsDraw()
  if (!(await cueFlowStep(step.id)) || step.kind === 'relay') return false
  useStore.getState().setBatch(batch) // 保留按下開始前手動調過的人數
  return true
}
