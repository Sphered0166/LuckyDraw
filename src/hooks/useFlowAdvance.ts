import { useMemo } from 'react'
import { prizeLimit, useStore } from '../store/useStore'
import { activeFlowStep, startIndexOf, stepTitle } from '../lib/flow'
import { advanceText, flowAdvance, nothingToDraw, type FlowAdvance } from '../lib/flowAdvance'
import { cueFlowStep } from '../lib/flowCue'
import { useLive } from '../store/live'
import type { FlowStep } from '../store/types'
import { useUsedCounts } from './useLottery'

/** 推進流程要去哪一步（見 lib/flowAdvance）；大螢幕、管理端與手機遙控器共用 */
export function useFlowAdvance(): FlowAdvance {
  const flow = useStore((s) => s.flow)
  const prizes = useStore((s) => s.prizes)
  const usedCounts = useUsedCounts()
  return useMemo(
    () =>
      flowAdvance(flow, (id) => {
        const prize = prizes.find((p) => p.id === id)
        const used = usedCounts[id] ?? 0
        return { used, left: prize ? Math.max(0, prizeLimit(prize) - used) : 0 }
      }),
    [flow, prizes, usedCounts],
  )
}

/** 停在沒有東西可抽的環節時，控制台與手機的抽獎區要顯示什麼、按鈕按下去做什麼 */
export type OffDraw = { title: string; hint: string; label: string; next: (() => void) | null }

const OFF_DRAW_HINT: Record<FlowStep['kind'], string> = {
  slides: 'PPT 放映中',
  interlude: '過場畫面',
  ending: '抽獎結束頁',
  relay: '這場接力抽獎沒有在進行，可以從獎項切換重新開啟',
  lottery: '這個環節還沒選擇獎項，請到電腦的「流程編排」設定，或直接進入下一環節',
}

/**
 * 和大螢幕一致：停在簡報、過場等環節時只能推進流程。
 * 這時選中的仍是前一個獎項，照樣提供「開始抽獎」會跳回那個獎項並開始滾動。
 */
export function useOffDraw(): OffDraw | null {
  const flow = useStore((s) => s.flow)
  const prizes = useStore((s) => s.prizes)
  const rolling = useLive((s) => s.snapshot.phase === 'rolling')
  const advance = useFlowAdvance()
  const step = activeFlowStep(flow)
  if (rolling || !step || !nothingToDraw(step)) return null
  const { target } = advance
  return {
    title: stepTitle(step, prizes) || OFF_DRAW_HINT[step.kind],
    hint: OFF_DRAW_HINT[step.kind],
    label: advanceText(advance, step),
    next: target && (() => void cueFlowStep(target.id, startIndexOf(target))),
  }
}
