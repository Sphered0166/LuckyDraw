import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { controlPresentation, readPresentationStatus } from '../lib/api'
import { recoverDisplay, runCue, syncFlow } from '../lib/flowCue'
import {
  activeFlowStep,
  adjacentFlowPosition,
  deckPlaybackId,
  findAdjacentSameDeckStep,
  nativeDeckOf,
  nativePageOf,
  selectionIndexOfDeckPage,
  startIndexOf,
} from '../lib/flow'
import { sameClick, startPolling, type ClickProgress } from '../lib/polling'
import { toastError } from '../components/Toast'
import { flowStart } from '../lib/flowAdvance'
import { useFlowAdvance } from './useFlowAdvance'
import type { FlowDeck } from '../store/types'

/** 原生放映期間多久查一次 PowerPoint 的狀態（跟上用簡報筆直接翻頁的情況） */
const STATUS_POLL_MS = 1800

/**
 * 現場流程播放控制 Hook：供電腦端「流程編排」與手機「遙控器」共用同一套
 * 環節切換、PowerPoint 原生動畫翻頁、圖片投影片/過場切換畫面與狀態同步邏輯。
 */
export function useFlowController() {
  const flow = useStore((s) => s.flow)
  const activateFlowStep = useStore((s) => s.activateFlowStep)
  const storageMode = useStorage((s) => s.mode)
  const phase = useLive((s) => s.snapshot.phase)

  const [cueBusy, setCueBusy] = useState(false)
  const [nativeRunning, setNativeRunning] = useState(false)
  const [nativeClick, setNativeClick] = useState<ClickProgress>(null)
  const commandBusy = useRef(false)

  const active = activeFlowStep(flow)
  const activeIndex = flow.steps.findIndex((step) => step.id === flow.activeStepId)
  const reusableDecks = (flow.decks ?? []).filter((deck) => deck.pages.length > 0)
  const nativeDeck = active ? nativeDeckOf(active) : null
  /** 還沒進流程時按「開始」會去哪一步、按鈕上寫什麼：有抽獎進度就接續，不是從第一步重來 */
  const start = flowStart(useFlowAdvance(), flow.steps)

  const activate = async (id: string | null, slideIndex = 0) => {
    if (phase === 'rolling') {
      toastError('請先停止目前抽獎，再切換流程')
      return
    }
    if (commandBusy.current) return
    commandBusy.current = true
    setCueBusy(true)
    try {
      const result = await runCue(id, slideIndex)
      if (result && result.running !== null) {
        setNativeRunning(result.running)
        setNativeClick(result.click)
      }
    } catch (error) {
      setNativeRunning(false)
      setNativeClick(null)
      await recoverDisplay()
      toastError(error instanceof Error ? error.message : 'PPT 放映操作失敗，請在流程編排檢查放映狀態')
    } finally {
      commandBusy.current = false
      setCueBusy(false)
    }
  }

  const changeStep = (delta: -1 | 1) => {
    const next = delta === 1 && activeIndex < 0 ? start.step : flow.steps[activeIndex + delta]
    if (next) void activate(next.id, startIndexOf(next))
  }

  const turnSlide = async (delta: -1 | 1) => {
    if (commandBusy.current) return
    const step = active
    const deck = step ? nativeDeckOf(step) : null
    if (step?.kind === 'slides' && deck && step.nativePlayback && storageMode === 'json') {
      commandBusy.current = true
      setCueBusy(true)
      try {
        const before = await readPresentationStatus(deck)
        if (!before.running) {
          setNativeRunning(false)
          setNativeClick(null)
          commandBusy.current = false
          await activate(step.id, flow.slideIndex)
          return
        }
        const selectedIndex = selectionIndexOfDeckPage(step, before.slide)
        const index = selectedIndex >= 0 ? selectedIndex : flow.slideIndex
        let status
        if (delta > 0 && (before.clickIndex ?? 0) < (before.clickCount ?? 0)) {
          status = await controlPresentation('next', deck)
        } else if (delta < 0 && (before.clickIndex ?? 0) > 0) {
          status = await controlPresentation('previous', deck)
        } else {
          const nextIndex = index + delta
          if (nextIndex < 0 || nextIndex >= step.slideAssetIds.length) {
            const next = activeIndex >= 0 ? flow.steps[activeIndex + delta] : null
            if (next) {
              const targetSlideIndex = delta < 0 && next.kind === 'slides'
                ? Math.max(0, next.slideAssetIds.length - 1)
                : startIndexOf(next)
              const nextDeck = next.kind === 'slides' && next.nativePlayback ? nativeDeckOf(next) : null
              if (nextDeck && nextDeck === deck) {
                // 相鄰環節來自同一份 PPT：直接在已有放映視窗內跳到目標頁，不重開簡報、不吞鍵且保留原生動畫。
                const targetPage = nativePageOf(next, targetSlideIndex)
                status = await controlPresentation('goto', deck, targetPage)
                activateFlowStep(next.id, targetSlideIndex)
                await syncFlow()
                if (status.running) {
                  setNativeRunning(true)
                  setNativeClick({ index: status.clickIndex ?? 0, count: status.clickCount ?? 0 })
                } else {
                  setNativeRunning(false)
                  setNativeClick(null)
                }
                return
              }
              commandBusy.current = false
              await activate(next.id, targetSlideIndex)
            } else if (delta > 0) {
              commandBusy.current = false
              await activate(null)
            }
            return
          }
          const sourcePage = nativePageOf(step, nextIndex)
          const adjacent = sourcePage === before.slide + delta
          status = await controlPresentation(adjacent ? (delta > 0 ? 'next' : 'previous') : 'goto', deck, sourcePage)
        }
        if (status.running) {
          setNativeRunning(true)
          setNativeClick({ index: status.clickIndex ?? 0, count: status.clickCount ?? 0 })
          // PowerPoint 報的是原始 deck 頁碼，翻譯回本環節第幾屏。
          if (status.slide > 0) {
            const mapped = selectionIndexOfDeckPage(step, status.slide)
            if (mapped >= 0 && mapped !== flow.slideIndex) {
              activateFlowStep(step.id, mapped)
              await syncFlow()
            }
          }
        } else {
          setNativeRunning(false)
          setNativeClick(null)
          if (delta > 0) {
            const next = activeIndex >= 0 ? flow.steps[activeIndex + 1] : null
            if (next) {
              commandBusy.current = false
              await activate(next.id, startIndexOf(next))
            }
          }
        }
      } catch (error) {
        toastError(error instanceof Error ? error.message : 'PowerPoint 翻頁失敗')
      } finally {
        commandBusy.current = false
        setCueBusy(false)
      }
      return
    }
    const next = adjacentFlowPosition(flow, delta)
    if (next) await activate(next.id, next.slideIndex)
  }

  const playDeckPage = (deck: FlowDeck, originalPage: number) => {
    const index = deck.pages.findIndex((page, position) => (page.pptxPage ?? position + 1) === originalPage)
    if (index >= 0) void activate(deckPlaybackId(deck), index)
  }

  useEffect(() => {
    const stepId = active?.id ?? null
    if (!stepId || !nativeDeck || !active?.nativePlayback || storageMode !== 'json') {
      setNativeRunning(false)
      setNativeClick(null)
      return
    }
    let cancelled = false
    const deck = nativeDeck
    const check = async () => {
      if (commandBusy.current) return
      try {
        const status = await controlPresentation('status', deck)
        if (cancelled) return
        setNativeRunning(status.running)
        // 進度沒變就沿用原本的物件：否則每查一次整個流程清單都要重畫
        const click: ClickProgress = status.running ? { index: status.clickIndex ?? 0, count: status.clickCount ?? 0 } : null
        setNativeClick((previous) => (sameClick(previous, click) ? previous : click))
        const current = useStore.getState().flow
        if (status.running && status.slide > 0 && current.activeStepId === stepId) {
          const step = activeFlowStep(current)
          const index = step ? selectionIndexOfDeckPage(step, status.slide) : -1
          if (index >= 0 && index !== current.slideIndex) {
            activateFlowStep(stepId, index)
          } else if (index < 0 && step) {
            const curStepIdx = current.steps.findIndex((item) => item.id === stepId)
            const matched = findAdjacentSameDeckStep(current.steps, curStepIdx, deck, status.slide)
            if (matched) activateFlowStep(matched.step.id, matched.slideIndex)
          }
        }
      } catch {
        if (!cancelled) {
          setNativeRunning(false)
          setNativeClick(null)
        }
      }
    }
    // 每查一次伺服器就要問一次 PowerPoint：上一次有結果才查下一次，慢的時候不會越疊越多
    const stopPolling = startPolling(check, STATUS_POLL_MS)
    return () => {
      cancelled = true
      stopPolling()
    }
  }, [active?.id, active?.nativePlayback, nativeDeck, storageMode, activateFlowStep])

  return {
    flow,
    active,
    activeIndex,
    reusableDecks,
    nativeDeck,
    start,
    cueBusy,
    nativeRunning,
    nativeClick,
    setNativeRunning,
    setNativeClick,
    activate,
    changeStep,
    turnSlide,
    playDeckPage,
  }
}
