import { useMemo } from 'react'
import { eligiblePeople } from '../lib/zones'
import { activeFlowStep, isDrawStep, stepPrizeIds, stepTitle, unplacedPrizes } from '../lib/flow'
import { giftLabel } from '../lib/gifts'
import { cueFlowStep, selectPrize } from '../lib/flowCue'
import { isOpenRelay, ORDER_LABELS, useRelay } from '../store/relay'
import { useStore, usedCount, winCountMap, prizeLimit } from '../store/useStore'
import type { FlowStep, Person, Prize } from '../store/types'

/**
 * 抽獎池：分區符合該獎項、且未達中獎次數上限的人；傳 null 代表不限獎項（整場統計用）。
 * useMemo 保證引用穩定，避免定時器被反覆重建
 */
export function usePool(prize: Prize | null): Person[] {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const maxWins = useStore((s) => s.draw.maxWinsPerPerson)
  return useMemo(() => {
    const counts = winCountMap(records)
    const limit = Math.max(1, maxWins)
    return eligiblePeople(people, prize).filter((p) => (counts.get(p.id) ?? 0) < limit)
  }, [people, records, maxWins, prize])
}

export function useCurrentPrize(): Prize {
  const prizes = useStore((s) => s.prizes)
  const selected = useStore((s) => s.selectedPrizeId)
  return useMemo(() => prizes.find((p) => p.id === selected) ?? prizes[0], [prizes, selected])
}

/** 每個獎項已用掉的名額 */
export function useUsedCounts(): Record<string, number> {
  const records = useStore((s) => s.records)
  return useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])
}

export function useUsedCount(prizeId: string): number {
  const counts = useUsedCounts()
  return counts[prizeId] ?? 0
}

/**
 * 本輪實際可抽人數 —— 同時受「設定人數 / 獎項剩餘名額 / 抽獎池」三重限制。
 * 獎項剩餘名額按 min(獎品數量, 最大抽出量) 計算。
 */
export function useEffectiveBatch(): number {
  const batch = useStore((s) => s.batch)
  const records = useStore((s) => s.records)
  const prize = useCurrentPrize()
  const pool = usePool(prize)
  return useMemo(() => {
    const used = records.filter((r) => r.prizeId === prize.id).length
    const remaining = Math.max(0, prizeLimit(prize) - used)
    return Math.max(0, Math.min(batch, remaining, pool.length))
  }, [batch, records, pool, prize])
}

/** 可以抽的項目：流程裡的抽獎環節，後面接還沒排進流程的獎項 */
export type DrawItem = {
  key: string
  /** null 代表獎項還沒排進流程 */
  step: FlowStep | null
  title: string
  note: string
  used: number
  limit: number
  done: boolean
  active: boolean
  /** 輪到之前就列在大螢幕上 */
  show: boolean
  select: () => Promise<boolean>
}

export function useDrawItems(): DrawItem[] {
  const flow = useStore((s) => s.flow)
  const prizes = useStore((s) => s.prizes)
  const selected = useStore((s) => s.selectedPrizeId)
  const { session, sessions } = useRelay((s) => s.view)
  const used = useUsedCounts()
  return useMemo(() => {
    const count = (list: readonly Prize[]) => ({
      used: list.reduce((sum, p) => sum + (used[p.id] ?? 0), 0),
      limit: list.reduce((sum, p) => sum + prizeLimit(p), 0),
    })
    const steps = flow.steps.filter(isDrawStep).flatMap((step): DrawItem[] => {
      const ids = stepPrizeIds(step)
      const list = prizes.filter((p) => ids.includes(p.id))
      if (!list.length) return []
      const n = count(list)
      const own = sessions.find((s) => s.stepId === step.id)
      return [{
        key: step.id,
        step,
        title: stepTitle(step, prizes),
        note: step.relay ? ORDER_LABELS[step.relay.order] : giftLabel(list[0]),
        ...n,
        done: n.used >= n.limit || (!!own && !isOpenRelay(own)),
        active: step.id === flow.activeStepId,
        show: !!step.show,
        select: () => cueFlowStep(step.id),
      }]
    })
    const idle = !activeFlowStep(flow) && !session
    const rest = unplacedPrizes(flow, prizes).map((p): DrawItem => {
      const n = count([p])
      return { key: p.id, step: null, title: p.name, note: giftLabel(p), ...n, done: n.used >= n.limit, active: idle && p.id === selected, show: false, select: () => selectPrize(p.id) }
    })
    return [...steps, ...rest]
  }, [flow, prizes, selected, session, sessions, used])
}

export function currentUsedCount(): number {
  const s = useStore.getState()
  return usedCount(s, s.selectedPrizeId)
}
