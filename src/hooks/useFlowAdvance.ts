import { useMemo } from 'react'
import { prizeLimit, useStore } from '../store/useStore'
import { flowAdvance, type FlowAdvance } from '../lib/flowAdvance'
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
