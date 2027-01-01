import { useMemo } from 'react'
import { useStore } from '../store/useStore'
import { computeStageWallLayout, showcaseCapacity, showcasePaging, type StageWallLayout } from '../lib/stageLayout'
import { effectiveWinnerSort, paginateWinners, type WinnerPage } from '../lib/winnerPages'
import type { Winner } from '../store/types'

type Args = {
  /** 全螢幕名單是否開著 */
  active: boolean
  /** 大獎滾動中（全螢幕跑名字）：不是得主名單，不分頁 */
  rolling: boolean
  people: Winner[]
  /** 名單目前實際可用的大小（分頁列出現時已經扣掉它） */
  viewport: { width: number; height: number }
  /** 名單加分頁列合起來的高度，以及分頁列本身的高度（還沒出現是 0） */
  area: { height: number; pager: number }
  isGrandDone: boolean
  /** 目前想看第幾頁（從 0 起算）；超出範圍時自動收回最後一頁 */
  page: number
}

export type ShowcasePages = {
  /** 這一頁的版面 */
  layout: StageWallLayout | null
  /** 這一頁的人 */
  people: Winner[]
  /** 這一頁是哪些部門（或分區、工號範圍）；只有一頁時是空字串 */
  label: string
  page: number
  total: number
}

const SINGLE = (people: Winner[]): WinnerPage[] => [{ people, label: '' }]
/** 分頁列還沒出現、量不到高度時先用的估計值 */
const PAGER_HEIGHT_GUESS = 84

/**
 * 全螢幕中獎名單的分頁：一頁放不下時照「得主名單排序」的設定排好、分頁，
 * 每一頁各自算版面（人少的頁字比較大）。規則見 src/lib/winnerPages.ts。
 */
export function useShowcasePages({ active, rolling, people, viewport, area, isGrandDone, page }: Args): ShowcasePages {
  const roster = useStore((s) => s.roster)
  const sort = useStore((s) => s.draw.winnerSort)
  const roll = useStore((s) => s.people)
  const hasGift = useMemo(() => people.some((p) => p.gift), [people])
  const showId = roster.hasId
  const { width, height } = viewport
  // 要不要分頁用「不含分頁列」的高度判斷，分頁列出現與否不會影響結果（見 showcasePaging）
  const fullHeight = area.height || height
  const pagerHeight = area.pager || PAGER_HEIGHT_GUESS

  const pages = useMemo(() => {
    if (!active || !people.length) return SINGLE(people)
    const size = { count: people.length, width, height: fullHeight, isGrandDone, hasGift, showId }
    // 大獎滾動中是全螢幕跑名字，不是得主名單：只排出一頁放得下的人數
    if (rolling) return SINGLE(people.slice(0, showcaseCapacity(size)))
    const { paged, capacity } = showcasePaging({ ...size, pagerHeight })
    if (!paged) return SINGLE(people)
    const order = effectiveWinnerSort(sort, roster)
    // 分區以現在的名單為準：得主資料上記的是抽出當時的分區
    const zones = order === 'zone' ? new Map(roll.map((p) => [p.id, p.zones ?? []])) : null
    return paginateWinners(people, { sort: order, capacity, roster, zonesOf: zones ? (p) => zones.get(p.id) : undefined })
  }, [active, rolling, people, width, fullHeight, pagerHeight, isGrandDone, hasGift, showId, sort, roster, roll])

  const total = pages.length
  const safePage = Math.max(0, Math.min(page, total - 1))
  const current = pages[safePage]

  const layout = useMemo(
    () =>
      active
        ? computeStageWallLayout({
            count: Math.max(1, current.people.length),
            width,
            height,
            isWinners: !rolling,
            isGrandDone,
            mode: 'showcase',
            hasGift,
            showId,
          })
        : null,
    [active, current.people.length, width, height, rolling, isGrandDone, hasGift, showId],
  )

  return { layout, people: current.people, label: current.label, page: safePage, total }
}
