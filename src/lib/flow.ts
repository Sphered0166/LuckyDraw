import type { EventFlow, FlowDeck, FlowSlidePage, FlowStep } from '../store/types'

export function deckPlaybackId(deck: FlowDeck): string {
  return `deck:${deck.id}`
}

export function activeFlowStep(flow: EventFlow): FlowStep | null {
  const step = flow.steps.find((item) => item.id === flow.activeStepId)
  if (step) return step
  // 直接播放素材庫 PPT 是一個臨時播放位置，不向編排列表追加環節。
  const deck = flow.decks?.find((item) => deckPlaybackId(item) === flow.activeStepId)
  if (!deck) return null
  return {
    id: deckPlaybackId(deck), title: deck.name, kind: 'slides',
    slideAssetIds: deck.pages.map((page) => page.assetId), sourcePages: deck.pages,
    pptxAssetId: deck.pptxAssetId, nativePlayback: !!deck.pptxAssetId, prizeId: null,
  }
}

export function startIndexOf(step: FlowStep): number {
  return Math.max(0, Math.min(step.slideAssetIds.length - 1, step.startSlideIndex ?? 0))
}

/* ------------------------------------------------------------------ */
/* 選頁：一個環節只放自己要用的那幾頁                                    */
/* ------------------------------------------------------------------ */

/** 把任意輸入整理成來源頁列表：去掉無效項、按 assetId 去重 */
export function normalizePages(input: unknown): FlowSlidePage[] {
  if (!Array.isArray(input)) return []
  const pages: FlowSlidePage[] = []
  const seen = new Set<string>()
  for (const raw of input as Array<Partial<FlowSlidePage> | null>) {
    if (!raw || typeof raw.assetId !== 'string' || !raw.assetId) continue
    if (seen.has(raw.assetId)) continue
    seen.add(raw.assetId)
    const deck = typeof raw.pptxAssetId === 'string' && raw.pptxAssetId ? raw.pptxAssetId : null
    const page = Number(raw.pptxPage)
    pages.push({
      assetId: raw.assetId,
      pptxAssetId: deck,
      pptxPage: Number.isFinite(page) && page >= 1 ? Math.floor(page) : null,
    })
  }
  return pages
}

/**
 * 環節的來源頁清單。老資料沒有 `sourcePages`，那時 `slideAssetIds` 就是整份 deck
 * 的順序頁，所以頁碼 = 下標 + 1 —— 與舊行為一致。
 */
export function sourcePagesOf(step: FlowStep): FlowSlidePage[] {
  if (Array.isArray(step.sourcePages) && step.sourcePages.length > 0) return step.sourcePages
  const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
  return step.slideAssetIds.map((assetId, index) => ({
    assetId,
    pptxAssetId: deck,
    pptxPage: deck ? index + 1 : null,
  }))
}

/**
 * 本環節唯一的原始 deck。
 * 混入多份 deck、或夾了圖片頁（沒有 deck 頁碼）時返回 null —— 這時原生放映沒法用，
 * 呼叫方應當退回靜態圖片播放。
 */
export function nativeDeckOf(step: FlowStep): string | null {
  const pages = sourcePagesOf(step)
  if (!pages.length) return null
  const decks = new Set<string>()
  for (const page of pages) {
    if (!page.pptxAssetId || !page.pptxPage) return null
    decks.add(page.pptxAssetId)
  }
  return decks.size === 1 ? [...decks][0] : null
}

/** 本環節第 slideIndex 屏 → 它在原始 deck 裡的頁碼（原生放映 goto 用） */
export function nativePageOf(step: FlowStep, slideIndex: number): number {
  const assetId = step.slideAssetIds[slideIndex]
  if (!assetId) return slideIndex + 1
  return sourcePagesOf(step).find((page) => page.assetId === assetId)?.pptxPage ?? slideIndex + 1
}

/** 本環節選中的來源 PPTX 最小/最大頁碼，作為原生放映的可見範圍。 */
export function nativeRangeOf(step: FlowStep): { start: number; end: number } {
  const pages = step.slideAssetIds.map((_, index) => nativePageOf(step, index))
  return { start: Math.min(...pages), end: Math.max(...pages) }
}

/** PowerPoint 報回來的 deck 頁碼 → 本環節第幾屏；不在本次選頁範圍內返回 -1 */
export function selectionIndexOfDeckPage(step: FlowStep, deckPage: number): number {
  if (!Number.isFinite(deckPage) || deckPage < 1) return -1
  const sources = sourcePagesOf(step)
  return step.slideAssetIds.findIndex(
    (assetId) => sources.find((page) => page.assetId === assetId)?.pptxPage === deckPage,
  )
}

/** 已選頁始終按來源清單的順序排，勾選、追加之後順序不會亂 */
export function reorderSelection(step: FlowStep, slideAssetIds: readonly string[]): string[] {
  const order = new Map(sourcePagesOf(step).map((page, index) => [page.assetId, index]))
  return [...slideAssetIds].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER),
  )
}

/** 翻頁走到邊界時自然進入相鄰環節；不循環，避免誤操作回到開場。 */
export function adjacentFlowPosition(flow: EventFlow, delta: -1 | 1): { id: string; slideIndex: number } | null {
  const current = activeFlowStep(flow)
  if (!current) return flow.steps.length ? { id: flow.steps[0].id, slideIndex: startIndexOf(flow.steps[0]) } : null
  if (current.kind === 'slides') {
    const nextSlide = flow.slideIndex + delta
    if (nextSlide >= 0 && nextSlide < current.slideAssetIds.length) {
      return { id: current.id, slideIndex: nextSlide }
    }
  }
  const currentIndex = flow.steps.findIndex((step) => step.id === current.id)
  if (currentIndex < 0) return null
  const index = currentIndex + delta
  const next = flow.steps[index]
  if (!next) return null
  return {
    id: next.id,
    slideIndex: delta < 0 && next.kind === 'slides' ? Math.max(0, next.slideAssetIds.length - 1) : startIndexOf(next),
  }
}

/* ------------------------------------------------------------------ */
/* 完整 PPT 任意頁插入流程（自動拆分前後兩段）與相鄰同源段合併               */
/* ------------------------------------------------------------------ */

/** 去掉自動生成的頁碼區間字尾，避免多次拆分產生「第 1–12 頁 · 第 1–5 頁」套娃 */
export function baseSlideTitle(title: string): string {
  const cleaned = title.replace(/\s*·\s*(?:第\s*\d+(?:\s*[–-]\s*\d+)?\s*[頁页]|再次播放)\s*$/, '').trim()
  return cleaned || title.trim() || 'PPT 環節'
}

/** 按本段實際選中的頁碼區間生成清晰的環節標題 */
export function formatSlideRangeTitle(
  baseTitle: string,
  pages: readonly FlowSlidePage[],
  selectedIds: readonly string[],
): string {
  if (!selectedIds.length) return baseTitle
  const byId = new Map(pages.map((page, index) => [page.assetId, page.pptxPage ?? index + 1]))
  const nums = selectedIds.map((id, index) => byId.get(id) ?? index + 1)
  const first = nums[0]
  const last = nums[nums.length - 1]
  return nums.length === 1 || first === last
    ? `${baseTitle} · 第 ${first} 頁`
    : `${baseTitle} · 第 ${first}–${last} 頁`
}

/**
 * 在指定 PPT 環節的任意頁位置插入一個新流程環節：
 * - `splitAtSelectedIndex <= 0`：插在該 PPT 環節之前，不拆分
 * - `splitAtSelectedIndex >= slideAssetIds.length`：插在該 PPT 環節之後，不拆分
 * - 中間位置：自動拆分為「前半段 PPT → 新插入流程 → 後半段 PPT」，
 *   前後兩段共享同一份源 PPTX，原生 PowerPoint 放映繼續沿用原視窗。
 */
export function insertStepInSlideStep(
  flow: EventFlow,
  targetStepId: string,
  splitAtSelectedIndex: number,
  insertedStep: FlowStep,
  createId: () => string,
): { flow: EventFlow; focusStepId: string | null } {
  const targetIndex = flow.steps.findIndex((step) => step.id === targetStepId)
  if (targetIndex < 0) {
    return {
      flow: { ...flow, steps: [...flow.steps, insertedStep] },
      focusStepId: insertedStep.kind === 'slides' ? insertedStep.id : null,
    }
  }

  const target = flow.steps[targetIndex]
  const selected = target.slideAssetIds
  const pos = Math.max(0, Math.min(selected.length, Math.floor(splitAtSelectedIndex)))

  if (target.kind !== 'slides' || selected.length === 0 || pos === 0 || pos === selected.length) {
    const insertIndex = pos === 0 ? targetIndex : targetIndex + 1
    const steps = [...flow.steps]
    steps.splice(insertIndex, 0, insertedStep)
    return {
      flow: { ...flow, steps },
      focusStepId: pos === 0 ? target.id : (insertedStep.kind === 'slides' ? insertedStep.id : null),
    }
  }

  const beforeIds = selected.slice(0, pos)
  const afterIds = selected.slice(pos)
  const allSources = sourcePagesOf(target)
  const beforeIdSet = new Set(beforeIds)
  const afterIdSet = new Set(afterIds)
  const afterStartSourceIndex = allSources.findIndex((page) => page.assetId === afterIds[0])

  let beforeSources: FlowSlidePage[]
  let afterSources: FlowSlidePage[]
  if (
    afterStartSourceIndex > 0
    && beforeIds.every((id) => allSources.slice(0, afterStartSourceIndex).some((page) => page.assetId === id))
    && afterIds.every((id) => allSources.slice(afterStartSourceIndex).some((page) => page.assetId === id))
  ) {
    beforeSources = allSources.slice(0, afterStartSourceIndex)
    afterSources = allSources.slice(afterStartSourceIndex)
  } else {
    beforeSources = allSources.filter((page) => beforeIdSet.has(page.assetId))
    afterSources = allSources.filter((page) => afterIdSet.has(page.assetId))
  }

  const baseTitle = baseSlideTitle(target.title)
  const beforeStep: FlowStep = {
    ...target,
    title: formatSlideRangeTitle(baseTitle, beforeSources, beforeIds),
    slideAssetIds: beforeIds,
    sourcePages: beforeSources,
    startSlideIndex: Math.min(beforeIds.length - 1, Math.max(0, target.startSlideIndex ?? 0)),
  }
  const afterStep: FlowStep = {
    ...target,
    id: createId(),
    title: formatSlideRangeTitle(baseTitle, afterSources, afterIds),
    slideAssetIds: afterIds,
    sourcePages: afterSources,
    startSlideIndex: 0,
  }

  const steps = [...flow.steps]
  steps.splice(targetIndex, 1, beforeStep, insertedStep, afterStep)

  let activeStepId = flow.activeStepId
  let slideIndex = flow.slideIndex
  if (flow.activeStepId === target.id && flow.slideIndex >= pos) {
    activeStepId = afterStep.id
    slideIndex = flow.slideIndex - pos
  }

  return {
    flow: { ...flow, steps, activeStepId, slideIndex },
    focusStepId: afterStep.id,
  }
}

/** 在任意流程條目之前或之後直接插入一個新環節 */
export function insertStepAt(flow: EventFlow, index: number, insertedStep: FlowStep): EventFlow {
  return insertStepsAt(flow, index, [insertedStep])
}

/** 在任意位置一次性插入一條或多條流程環節 */
export function insertStepsAt(flow: EventFlow, index: number, insertedSteps: readonly FlowStep[]): EventFlow {
  if (!insertedSteps.length) return flow
  const pos = Math.max(0, Math.min(flow.steps.length, Math.floor(index)))
  const steps = [...flow.steps]
  steps.splice(pos, 0, ...insertedSteps)
  return { ...flow, steps }
}

/**
 * 把一份完整 PPT（或一組投影片）切成一張一張的獨立流程步驟：
 * 每張共享同一份源 `pptxAssetId` 與原始頁碼 `pptxPage`，
 * 既可在任意兩張之間直接插入抽獎/過場，又保證 PowerPoint 原生放映只開啟一次同一簡報。
 */
export function buildSingleSlideSteps(
  title: string,
  pages: readonly FlowSlidePage[],
  pptxAssetId: string | null,
  createId: () => string,
  nativePlayback = !!pptxAssetId,
): FlowStep[] {
  const base = baseSlideTitle(title)
  return pages.map((page, index) => {
    const deckId = page.pptxAssetId ?? pptxAssetId
    const pageNum = page.pptxPage ?? index + 1
    return {
      id: createId(),
      kind: 'slides',
      title: `${base} · 第 ${pageNum} 頁`,
      slideAssetIds: [page.assetId],
      sourcePages: [page],
      pptxAssetId: deckId,
      nativePlayback: !!deckId && nativePlayback,
      startSlideIndex: 0,
      prizeId: null,
    }
  })
}

/** 把已有的多頁 PPT 環節一鍵展開為一張一張的獨立流程步驟，並保持大螢幕啟用頁不跳變 */
export function expandStepToSingleSlides(
  flow: EventFlow,
  stepId: string,
  createId: () => string,
): EventFlow {
  const index = flow.steps.findIndex((step) => step.id === stepId)
  if (index < 0) return flow
  const target = flow.steps[index]
  if (target.kind !== 'slides' || target.slideAssetIds.length <= 1) return flow

  const byId = new Map(sourcePagesOf(target).map((page) => [page.assetId, page]))
  const selectedPages = target.slideAssetIds.map((assetId, pos) => (
    byId.get(assetId) ?? { assetId, pptxAssetId: target.pptxAssetId ?? null, pptxPage: target.pptxAssetId ? pos + 1 : null }
  ))
  const expanded = buildSingleSlideSteps(
    target.title,
    selectedPages,
    target.pptxAssetId ?? null,
    createId,
    target.nativePlayback !== false,
  )
  // 第 1 張沿用原環節 ID，減少不必要的 key 重掛
  expanded[0] = { ...expanded[0], id: target.id }

  const steps = [...flow.steps]
  steps.splice(index, 1, ...expanded)

  let activeStepId = flow.activeStepId
  let slideIndex = flow.slideIndex
  if (flow.activeStepId === target.id) {
    const clamped = Math.max(0, Math.min(expanded.length - 1, flow.slideIndex))
    activeStepId = expanded[clamped].id
    slideIndex = 0
  }
  return { ...flow, steps, activeStepId, slideIndex }
}

/**
 * PowerPoint 現場用翻頁器直接翻頁時，在緊鄰連續的同源 PPT 環節內定位對應頁，
 * 自動同步目前醒目顯示步驟，但不越過中間插入的抽獎/過場環節。
 */
export function findAdjacentSameDeckStep(
  steps: readonly FlowStep[],
  activeIndex: number,
  deckId: string,
  deckPage: number,
): { step: FlowStep; slideIndex: number } | null {
  if (activeIndex < 0 || !deckId || !Number.isFinite(deckPage) || deckPage < 1) return null
  for (const dir of [1, -1] as const) {
    for (let i = activeIndex + dir; i >= 0 && i < steps.length; i += dir) {
      const candidate = steps[i]
      if (candidate.kind !== 'slides' || !candidate.nativePlayback || nativeDeckOf(candidate) !== deckId) break
      const idx = selectionIndexOfDeckPage(candidate, deckPage)
      if (idx >= 0) return { step: candidate, slideIndex: idx }
    }
  }
  return null
}

/** 判斷第 index 步與下一步是否來自同一份 PPT 且可無衝突合併 */
export function canMergeWithNextSlideStep(steps: readonly FlowStep[], index: number): boolean {
  const current = steps[index]
  const next = steps[index + 1]
  if (!current || !next || current.kind !== 'slides' || next.kind !== 'slides') return false
  const currentDeck = nativeDeckOf(current)
  const nextDeck = nativeDeckOf(next)
  if (!currentDeck || currentDeck !== nextDeck) return false
  const currentIds = new Set(current.slideAssetIds)
  return next.slideAssetIds.every((id) => !currentIds.has(id))
}

/** 把相鄰的兩段同源 PPT 環節重新合併為一個連續環節 */
export function mergeAdjacentSlideSteps(flow: EventFlow, index: number): EventFlow {
  if (!canMergeWithNextSlideStep(flow.steps, index)) return flow
  const current = flow.steps[index]
  const next = flow.steps[index + 1]

  const mergedSources = normalizePages([...sourcePagesOf(current), ...sourcePagesOf(next)])
  const mergedSelected = [...current.slideAssetIds, ...next.slideAssetIds]
  const baseTitle = baseSlideTitle(current.title)
  const mergedStep: FlowStep = {
    ...current,
    title: formatSlideRangeTitle(baseTitle, mergedSources, mergedSelected),
    slideAssetIds: mergedSelected,
    sourcePages: mergedSources,
    nativePlayback: current.nativePlayback || next.nativePlayback,
    startSlideIndex: Math.min(mergedSelected.length - 1, Math.max(0, current.startSlideIndex ?? 0)),
  }

  const steps = [...flow.steps]
  steps.splice(index, 2, mergedStep)

  let activeStepId = flow.activeStepId
  let slideIndex = flow.slideIndex
  if (flow.activeStepId === next.id) {
    activeStepId = current.id
    slideIndex = current.slideAssetIds.length + flow.slideIndex
  }

  return { ...flow, steps, activeStepId, slideIndex }
}
