/**
 * 「作廢並重抽」：記錄作廢之後，把大螢幕帶到該重抽的地方。
 * 一般抽獎切到那個獎項，本輪人數設成作廢的人數；接力抽獎回到那一場，由下一位接著抽。
 */

import { freshRelaySessions, isOpenRelay, useRelay, type RelayOutline } from '../store/relay'
import { autoBatchFor, drawPool, remainingOf, useStore } from '../store/useStore'
import type { WinRecord } from '../store/types'
import { activeFlowStep, stepTitle } from './flow'
import { cueFlowStep, selectPrize, syncFlow } from './flowCue'

export type RedrawCue =
  /** 已切到獎項，count 是本輪要重抽的人數；0 代表名單裡已經沒有人可以抽 */
  | { kind: 'prize'; title: string; count: number }
  /** 已回到接力抽獎的場次 */
  | { kind: 'relay'; title: string }
  /** 那一場已經沒有可以上台的人，沒有切換 */
  | { kind: 'relay-finished'; title: string }

/** done：剛作廢的記錄（同一輪）。回傳 null 代表沒有切換成功，要請操作的人自己選 */
export async function cueRedraw(done: readonly WinRecord[]): Promise<RedrawCue | null> {
  const [first] = done
  if (!first) return null
  if (first.relayId) {
    const sessions = await freshRelaySessions()
    if (!sessions) return null
    const session = sessions.find((s) => s.id === first.relayId)
    if (session) return cueRelay(session)
    // 那一場的進度已經清除：名額回到獎項，照一般方式選獎項
  }
  return cuePrize(first.prizeId, done.filter((r) => r.prizeId === first.prizeId).length)
}

async function cueRelay(session: RelayOutline): Promise<RedrawCue | null> {
  const { flow, prizes } = useStore.getState()
  const step = flow.steps.find((s) => s.id === session.stepId)
  const title = (step && stepTitle(step, prizes)) || session.title
  if (!isOpenRelay(session)) return { kind: 'relay-finished', title }
  const { view, send } = useRelay.getState()
  // 臨時加開的場次不在流程裡：直接叫回來
  const ok = step ? await cueFlowStep(step.id) : view.session?.id === session.id || (await send('resume', { id: session.id }))
  return ok ? { kind: 'relay', title } : null
}

async function cuePrize(prizeId: string, count: number): Promise<RedrawCue | null> {
  const prize = useStore.getState().prizes.find((p) => p.id === prizeId)
  if (!prize || !(await selectPrize(prize.id))) return null
  const state = useStore.getState()
  const active = activeFlowStep(state.flow)
  // 這個獎項現在排在接力抽獎裡：畫面已經切過去，由接力的按鈕開始
  if (active?.kind === 'relay') return { kind: 'relay', title: stepTitle(active, state.prizes) }
  // 作廢的人移出名單之後，可能已經沒有人可以抽
  if (Math.min(remainingOf(state, prize.id), drawPool(state, prize).length) <= 0) return { kind: 'prize', title: prize.name, count: 0 }
  // 只補抽作廢的人數，不是照平常的每輪人數
  state.setBatch(Math.min(count, autoBatchFor(state, prize.id)))
  try {
    // 切換獎項時存的是平常的每輪人數，這裡要明確再存一次：
    // 新的人數若剛好等於切換前的數字，自動存檔會當成沒變而不送出
    await syncFlow()
  } catch {
    return null
  }
  return { kind: 'prize', title: prize.name, count: useStore.getState().batch }
}
