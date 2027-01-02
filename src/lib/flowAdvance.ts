/**
 * 大螢幕推進流程要去哪一步。
 * - 下一環節：目前環節的下一步
 * - 接續流程：程式重開（或離開過流程）之後，從抽獎的進度推算該接著哪一步，不是從第一步重來
 */

import type { EventFlow, FlowStep, Phase } from '../store/types'
import { advanceLabel, stepPrizeIds } from './flow.ts'

/** 一個獎項抽了幾份、還剩幾份 */
export type PrizeProgress = { used: number; left: number }

/** 還沒選獎項的抽獎環節：沒有東西可抽，不能拿上一個獎項來抽 */
export const isUnassignedDraw = (step: FlowStep | null | undefined): boolean => step?.kind === 'lottery' && !step.prizeId

/** 停在沒有東西可以按「開始抽獎」的環節：簡報、過場、結束頁、已收起的接力，或還沒選獎項的抽獎環節 */
export const nothingToDraw = (step: FlowStep): boolean => step.kind !== 'lottery' || isUnassignedDraw(step)

/** 目前環節的下一步；已經是最後一步、或目前不在流程的任何一步時回傳 null */
export function nextFlowStep(flow: Pick<EventFlow, 'steps' | 'activeStepId'>): FlowStep | null {
  const at = flow.steps.findIndex((step) => step.id === flow.activeStepId)
  return at < 0 ? null : (flow.steps[at + 1] ?? null)
}

/**
 * 從抽獎進度推算流程該接著哪一步：
 * - 抽到一半的抽獎環節：接著抽
 * - 沒抽完但後面的獎已經開抽：是主持人決定不抽完就往下走，當成走過了，不跳回去
 * - 上一個抽獎環節抽完了：從它的下一步開始，中間的簡報與過場不跳過
 * - 全部抽完：最後一個抽獎環節之後；後面沒有環節時回傳 null，代表流程結束
 * 用進度推算而不另外記位置，清空記錄後自然回到第一步，不會留下過期的位置。
 */
export function resumeFlowStep(flow: Pick<EventFlow, 'steps'>, progressOf: (prizeId: string) => PrizeProgress): FlowStep | null {
  const draws = flow.steps.flatMap((step, index) => {
    const progress = stepPrizeIds(step).map(progressOf)
    if (!progress.length) return []
    return [{ index, used: progress.reduce((sum, p) => sum + p.used, 0), left: progress.reduce((sum, p) => sum + p.left, 0) }]
  })
  const lastStarted = draws.reduce((last, d, i) => (d.used > 0 ? i : last), -1)
  const pending = draws.find((d, i) => d.left > 0 && !(d.used > 0 && i < lastStarted))
  if (pending && pending.used > 0) return flow.steps[pending.index]
  // 下一個要抽的環節還沒開始（或已經沒有要抽的）：從前一個抽獎環節的下一步接著
  const done = pending ? draws.filter((d) => d.index < pending.index).at(-1) : draws.at(-1)
  return flow.steps[done ? done.index + 1 : 0] ?? null
}


/** 推進流程的按鈕要去哪一步。target 為 null 代表流程已經結束；resuming 是從中途接續（不是從第一步開始） */
export type FlowAdvance = { target: FlowStep | null; inFlow: boolean; resuming: boolean }

/**
 * 在流程中是下一步；目前不在流程的任何一步（程式剛重開、回到抽獎大螢幕、直接播放素材庫的 PPT）時照抽獎進度接續。
 * 大螢幕、管理端與手機遙控器都用這一個，三邊按下去會到同一步。
 */
export function flowAdvance(flow: Pick<EventFlow, 'steps' | 'activeStepId'>, progressOf: (prizeId: string) => PrizeProgress): FlowAdvance {
  const inFlow = flow.steps.some((step) => step.id === flow.activeStepId)
  const target = inFlow ? nextFlowStep(flow) : resumeFlowStep(flow, progressOf)
  return { target, inFlow, resuming: !inFlow && !!target && flow.steps[0]?.id !== target.id }
}

/**
 * 大螢幕待機：流程還沒開始，或停在沒有東西可抽的環節。不預告任何獎項，按空格鍵是推進流程，不是抽獎。
 * 停在簡報、過場等環節時，不論選中的獎項有沒有排進流程都一樣，否則會抽出那個獎項並離開流程。
 * 不在任何環節時，選中的獎項沒排進流程代表主持人要單獨抽它，不算待機。
 */
export function isStandby(phase: Phase, step: FlowStep | null, selectedPlaced: boolean): boolean {
  if (phase !== 'idle') return false
  return step ? nothingToDraw(step) : selectedPlaced
}

/**
 * 選中的獎項已經抽不了（抽完、沒有人可抽）時，按鈕改成推進流程，不必回管理端切換。
 * 不在任何環節時也要能走：單獨抽完沒排進流程的獎項、或揭曉時環節被刪掉，都會停在這裡。
 */
export function canMoveOn(at: { phase: Phase; canDraw: boolean; step: FlowStep | null; prizeId: string; target: FlowStep | null }): boolean {
  if (at.phase === 'rolling' || at.canDraw || !at.target) return false
  return !at.step || (at.step.kind === 'lottery' && at.step.prizeId === at.prizeId)
}

/** 推進流程的按鈕文字；大螢幕、控制台與手機都用這一個。step 是目前停在哪一步（直接播放素材庫的 PPT 也算） */
export function advanceText({ target, inFlow, resuming }: FlowAdvance, step: FlowStep | null): string {
  if (!target) return '流程已結束'
  if (inFlow || step || target.kind === 'ending') return advanceLabel(target)
  return resuming ? '接續流程 →' : '開始流程 →'
}

/**
 * 大螢幕按 ↑ / ↓ 要選第幾個抽獎項目（清單見 useDrawItems，沒排進流程的獎項在最後面）。
 * 停在簡報、過場等環節時，從那個位置往前或往後找，不是跳到清單的頭尾。
 */
export function nextDrawIndex(items: readonly { step: FlowStep | null; active: boolean }[], flow: Pick<EventFlow, 'steps' | 'activeStepId'>, delta: -1 | 1): number {
  const current = items.findIndex((item) => item.active)
  if (current >= 0) return (current + delta + items.length) % items.length
  const here = flow.steps.findIndex((step) => step.id === flow.activeStepId)
  const positions = items.map(({ step }) => (step ? flow.steps.findIndex((s) => s.id === step.id) : Infinity))
  const near = here < 0 ? -1 : delta > 0 ? positions.findIndex((at) => at > here) : positions.filter((at) => at < here).length - 1
  return near >= 0 ? near : delta > 0 ? 0 : items.length - 1
}

/**
 * 管理端與手機還沒進流程時的「開始」按鈕：有進度就接續，沒有就從第一步。
 * 流程已經走完時從頭開始（彩排完要再走一次）；要去別的環節可以直接點那個環節投放。
 */
export function flowStart(advance: FlowAdvance, steps: readonly FlowStep[]): { step: FlowStep | null; label: string } {
  if (advance.target) return { step: advance.target, label: advance.resuming ? '接續流程 →' : '開始流程 →' }
  return steps[0] ? { step: steps[0], label: '從頭開始 →' } : { step: null, label: '開始流程 →' }
}
