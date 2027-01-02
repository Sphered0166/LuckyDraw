import { useMemo } from 'react'
import { prizePool } from '../lib/prizePool'
import { activeFlowStep, isDrawStep, stepPrizeIds, stepTitle, unplacedPrizes } from '../lib/flow'
import { giftLabel, type GiftProgress } from '../lib/gifts'
import { cueFlowStep, selectPrize } from '../lib/flowCue'
import { isOpenRelay, ORDER_LABELS, useRelay } from '../store/relay'
import { drawableCount, giftOnTurn, useStore, usedCount, prizeLimit, type BatchScope } from '../store/useStore'
import { currentRecords, currentWinners } from '../lib/recordView'
import { useLive } from '../store/live'
import type { FlowStep, Person, Prize, WinRecord, Winner } from '../store/types'

/**
 * 抽獎池（規則見 lib/prizePool）；傳 null 代表不限獎項（整場統計用）。
 * useMemo 保證引用穩定，避免定時器被反覆重建
 */
export function usePool(prize: Prize | null): Person[] {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const maxWins = useStore((s) => s.draw.maxWinsPerPerson)
  return useMemo(() => prizePool(people, records, maxWins, prize), [people, records, maxWins, prize])
}

export function useCurrentPrize(): Prize {
  const prizes = useStore((s) => s.prizes)
  const selected = useStore((s) => s.selectedPrizeId)
  return useMemo(() => prizes.find((p) => p.id === selected) ?? prizes[0], [prizes, selected])
}

/** 中獎記錄，姓名、部門與獎項名稱是現在的（記錄存的是抽出當下的，見 lib/recordView） */
export function useCurrentRecords(): WinRecord[] {
  const records = useStore((s) => s.records)
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  return useMemo(() => currentRecords(records, { people, prizes }), [records, people, prizes])
}

/** 這一輪揭曉的得主，姓名與部門是現在的 */
export function useRoundWinners(): Winner[] {
  const winners = useLive((s) => s.snapshot.winners)
  const people = useStore((s) => s.people)
  return useMemo(() => currentWinners(winners, people), [winners, people])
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

/** 計算名額要用到的資料；逐項訂閱，改音效之類不相干的設定時不會重算 */
function useDrawScope(): BatchScope {
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const people = useStore((s) => s.people)
  const draw = useStore((s) => s.draw)
  const flow = useStore((s) => s.flow)
  return useMemo(() => ({ prizes, records, people, draw, flow }), [prizes, records, people, draw, flow])
}

/** 本輪實際可抽人數：設定的人數，且不超過下一輪最多能抽的人數（見 drawableCount） */
export function useEffectiveBatch(): number {
  const batch = useStore((s) => s.batch)
  const scope = useDrawScope()
  const { id } = useCurrentPrize()
  return useMemo(() => Math.max(0, Math.min(batch, drawableCount(scope, id))), [batch, scope, id])
}

/** 「每種獎品分開抽」時現在輪到的那一種獎品 */
export function useGiftOnTurn(): GiftProgress | null {
  const scope = useDrawScope()
  const { id } = useCurrentPrize()
  return useMemo(() => giftOnTurn(scope, id), [scope, id])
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
