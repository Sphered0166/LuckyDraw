import { useEffect, useRef, useState } from 'react'
import { prizeLimit, useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { removeAsset, saveAsset } from '../lib/assets'
import { controlPresentation, setDisplayTarget, uploadPresentation } from '../lib/api'
import { uid } from '../lib/random'
import {
  advanceLabel,
  buildSingleSlideSteps,
  DEFAULT_ENDING_TITLE,
  endingStep,
  expandStepToSingleSlides,
  insertStepInSlideStep,
  insertStepsAt,
  isDrawStep,
  nativeDeckOf,
  nativePageOf,
  prizeStep,
  reorderSelection,
  setDrawMethod,
  setRelayConfig,
  sourcePagesOf,
  startIndexOf,
  stepOfPrize,
  stepPrizeIds,
  stepTitle,
  takePrizeStep,
  placePrizeStep,
  unplacedPrizes,
  type DrawMethod,
} from '../lib/flow'
import { useFlowController } from '../hooks/useFlowController'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { toast, toastError } from '../components/Toast'
import { useUsedCounts } from '../hooks/useLottery'
import { zoneLabel } from '../lib/zones'
import { giftProgress, isMultiGift } from '../lib/gifts'
import { NumberInput, Section, Switch } from './ui'
import { RelayConfigFields } from './RelayConfigFields'
import { discardRelay } from './RelaySection'
import { isOpenRelay, ORDER_LABELS, relayStatus, useRelay } from '../store/relay'
import { FlowPageEditor, type InsertFlowDraft } from './FlowPageEditor'
import type { FlowSlidePage, FlowStep, Prize, RelayConfig } from '../store/types'

function pptxPages(assetIds: string[], pptxAssetId: string | null): FlowSlidePage[] {
  return assetIds.map((assetId, index) => ({
    assetId,
    pptxAssetId,
    pptxPage: pptxAssetId ? index + 1 : null,
  }))
}

function newStep(
  kind: FlowStep['kind'],
  title: string,
  slideAssetIds: string[] = [],
  prizeId: string | null = null,
  pptxAssetId: string | null = null,
  sourcePages?: FlowSlidePage[],
): FlowStep {
  return {
    id: uid(),
    kind,
    title,
    slideAssetIds,
    prizeId,
    pptxAssetId,
    nativePlayback: !!pptxAssetId,
    startSlideIndex: 0,
    sourcePages: sourcePages ?? pptxPages(slideAssetIds, pptxAssetId),
  }
}

const KIND_LABELS: Record<FlowStep['kind'], string> = { slides: 'PPT', lottery: '抽獎', relay: '接力', interlude: '過場', ending: '結束' }

const METHODS: { key: DrawMethod; label: string }[] = [
  { key: 'normal', label: '一般抽獎' },
  { key: 'each', label: '每種獎品分開抽' },
  { key: 'relay', label: `接力：${ORDER_LABELS.relay}` },
  { key: 'list', label: `接力：${ORDER_LABELS.list}` },
  { key: 'shuffle', label: `接力：${ORDER_LABELS.shuffle}` },
]

const ONLY_ONE = '這場至少要留一個獎項；不想用接力的話，把抽法改回「一般抽獎」'

/** 抽獎環節的詳細設定：一般抽獎設定獎項與每輪人數；接力設定參加分區與要混在一起抽的獎項 */
function DrawStepEditor({ step, steps, onPatch, onRelay }: {
  step: FlowStep
  steps: FlowStep[]
  onPatch: (patch: Partial<FlowStep>) => void
  onRelay: (relay: RelayConfig) => void
}) {
  const prizes = useStore((s) => s.prizes)
  const batchMax = useStore((s) => s.draw.batchMax)
  const records = useStore((s) => s.records)
  const used = useUsedCounts()
  const started = useRelay((s) => s.view.sessions.find((x) => x.stepId === step.id))
  const otherSteps = (prizeId: string) => steps.flatMap((s, i) => (s.id !== step.id && stepPrizeIds(s).includes(prizeId) ? [i + 1] : []))

  if (step.kind === 'relay' && started) {
    return (
      <div className="relay-step-editor">
        <p className="gift-note">
          這場{isOpenRelay(started) ? '已經開始' : '已經完成'}（已抽出 {started.done} 人），設定不能再改。要修改或重抽，請先清除進度；中獎記錄不會刪除。
        </p>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => void discardRelay(started)}>清除進度，重新設定</button>
      </div>
    )
  }
  if (step.kind === 'relay' && step.relay) {
    return (
      <div className="relay-step-editor">
        <RelayConfigFields
          inFlow
          value={step.relay}
          onChange={(relay) => (relay.prizeIds.length ? onRelay(relay) : toastError(ONLY_ONE))}
          prizeNote={(id) => (otherSteps(id).length ? `第 ${otherSteps(id).join('、')} 步也會抽，先抽的會先用掉` : '')}
        />
        <p className="gift-note">人數與份數是依目前的中獎記錄試算，實際以進入這個環節時為準。</p>
      </div>
    )
  }

  const prize = prizes.find((p) => p.id === step.prizeId)
  const left = prize ? Math.max(0, prizeLimit(prize) - (used[prize.id] ?? 0)) : 0
  const perRound = Math.min(step.batch ?? left, batchMax)
  const others = prize ? otherSteps(prize.id) : []
  const eachGift = !!step.eachGift && !!prize && isMultiGift(prize)
  const rounds = eachGift ? giftProgress(prize, records).filter((gift) => gift.left > 0) : []
  return (
    <div className="relay-step-editor draw-step-editor">
      <label className="field">
        <span>獎項</span>
        <select value={step.prizeId ?? ''} onChange={(e) => onPatch({ prizeId: e.target.value || null })} aria-label="這個環節的獎項">
          <option value="">選擇獎項</option>
          {prizes.map((p) => <option key={p.id} value={p.id}>{p.name}（{prizeLimit(p)} 份）</option>)}
        </select>
      </label>
      {!eachGift && <div className="field">
        <span>每輪人數</span>
        <Switch checked={!step.batch} onChange={(on) => onPatch({ batch: on ? undefined : Math.max(1, Math.min(left, batchMax)) })} label="一次抽完" />
      </div>}
      {!eachGift && !!step.batch && (
        <label className="field">
          <span>每輪抽幾位</span>
          <NumberInput value={step.batch} min={1} max={batchMax} onChange={(batch) => onPatch({ batch })} ariaLabel="每輪抽幾位" />
        </label>
      )}
      {eachGift && (
        <p className="gift-note">
          {rounds.length ? `還要抽 ${rounds.length} 種，一輪一種：${rounds.map((gift) => `${gift.name} ${gift.left} 份`).join(' → ')}。` : '每種獎品都抽完了。'}
          抽過這個獎項的人不會再抽到下一種。
          {rounds.some((gift) => gift.left > batchMax) && <span className="gift-warn"> 每輪上限是 {batchMax} 人，超過的獎品會再分幾輪，可到「抽獎規則」調高。</span>}
          {others.length > 0 && <span className="gift-warn"> 第 {others.join('、')} 步也會抽這個獎項，先抽的會先用掉。</span>}
        </p>
      )}
      {prize && !eachGift && (
        <p className="gift-note">
          剩 {left} 份{left > 0 && perRound > 0 && `，${Math.ceil(left / perRound) > 1 ? `要按 ${Math.ceil(left / perRound)} 次開始才會抽完` : '按一次就抽完'}`}。
          {!step.batch && left > batchMax && <span className="gift-warn"> 每輪上限是 {batchMax} 人，可到「抽獎規則」調高。</span>}
          {others.length > 0 && <span className="gift-warn"> 第 {others.join('、')} 步也會抽這個獎項，先抽的會先用掉。</span>}
        </p>
      )}
    </div>
  )
}

/** 流程列表裡的單頁投影片迷你縮圖 */
function StepThumb({ assetId, alt }: { assetId: string; alt: string }) {
  const url = useAssetUrl(assetId)
  return url
    ? <img className="flow-step-thumb" src={url} alt={alt} loading="lazy" />
    : <span className="flow-step-thumb flow-step-thumb-empty" aria-hidden />
}

type InlineInsertKind = 'lottery' | 'interlude' | 'pptx' | 'reuse'

export function FlowSection() {
  const prizes = useStore((s) => s.prizes)
  const setFlow = useStore((s) => s.setFlow)
  const activateFlowStep = useStore((s) => s.activateFlowStep)
  const storageMode = useStorage((s) => s.mode)
  const phase = useLive((s) => s.snapshot.phase)
  const {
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
  } = useFlowController()

  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const inlinePptInput = useRef<HTMLInputElement>(null)

  const [busy, setBusy] = useState(false)
  const [openPages, setOpenPages] = useState<string | null>(null)
  const [openDraw, setOpenDraw] = useState<string | null>(null)
  const usedCounts = useUsedCounts()
  const relayView = useRelay((s) => s.view)
  const [showReuse, setShowReuse] = useState(false)
  const [reuseDeckId, setReuseDeckId] = useState('')
  const [reuseMode, setReuseMode] = useState<'single' | 'range'>('single')
  const [reuseFrom, setReuseFrom] = useState(1)
  const [reuseTo, setReuseTo] = useState(1)
  const [reuseFinished, setReuseFinished] = useState(false)
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)

  // 任意步驟行下方/上方的快捷插入狀態
  const [insertAnchorId, setInsertAnchorId] = useState<string | null>(null)
  const [insertPlacement, setInsertPlacement] = useState<'after' | 'before'>('after')
  const [insertKind, setInsertKind] = useState<InlineInsertKind>('lottery')
  const [insertPrizeId, setInsertPrizeId] = useState('')
  const [insertTitle, setInsertTitle] = useState('')
  /** 獎項已排在別的位置時：預設把它移過來；勾選後保留原位置，多抽一輪 */
  const [insertExtra, setInsertExtra] = useState(false)
  const [insertDeckId, setInsertDeckId] = useState('')
  const [insertDeckPage, setInsertDeckPage] = useState(1)

  const reuseDeck = reusableDecks.find((deck) => deck.id === reuseDeckId) ?? reusableDecks[0] ?? null
  const playerDeck = reusableDecks.find((deck) => deck.id === playerDeckId) ?? reusableDecks[0] ?? null
  const insertDeck = reusableDecks.find((deck) => deck.id === insertDeckId) ?? reusableDecks[0] ?? null
  const playerPageValue = playerDeck?.pages.some((page, index) => (page.pptxPage ?? index + 1) === playerPage)
    ? playerPage : playerDeck?.pages[0]?.pptxPage ?? 1

  const append = (step: FlowStep) => {
    const current = useStore.getState().flow
    setFlow({ ...current, steps: [...current.steps, step] })
    toast(`已加入「${stepTitle(step, prizes)}」`)
  }

  /** 用最新的 store 資料改某一環節，避免連續操作時讀到上一次渲染的舊 flow */
  const patchStepState = (id: string, patch: Partial<FlowStep>) => {
    const current = useStore.getState().flow
    setFlow({ ...current, steps: current.steps.map((step) => step.id === id ? { ...step, ...patch } : step) })
  }

  /** 記入素材庫：同一份 deck 只留一份，之後再匯入同名檔案會覆蓋舊的記錄 */
  const addDeck = (name: string, pptxAssetId: string, pages: FlowSlidePage[]) => {
    const current = useStore.getState().flow
    const decks = [...(current.decks ?? []).filter((deck) => deck.pptxAssetId !== pptxAssetId), { id: uid(), name, pptxAssetId, pages }]
    setFlow({ ...current, decks })
  }

  /** 往已有環節裡追加頁（不新建環節）：來源清單與已選頁同時加 */
  const appendPagesToStep = (stepId: string, pages: FlowSlidePage[], pptxAssetId?: string | null) => {
    const current = useStore.getState().flow
    setFlow({
      ...current,
      steps: current.steps.map((step) => {
        if (step.id !== stepId) return step
        const merged: FlowStep = {
          ...step,
          sourcePages: [...sourcePagesOf(step), ...pages],
          pptxAssetId: pptxAssetId ?? step.pptxAssetId,
        }
        return { ...merged, slideAssetIds: reorderSelection(merged, [...step.slideAssetIds, ...pages.map((page) => page.assetId)]) }
      }),
    })
  }

  const patchStep = (id: string, patch: Partial<FlowStep>) => {
    patchStepState(id, patch)
    if (id === flow.activeStepId && (patch.prizeId || 'batch' in patch)) activateFlowStep(id, 0)
  }

  const changeMethod = (step: FlowStep, method: DrawMethod) => {
    const current = useStore.getState().flow
    setFlow(setDrawMethod(current, step.id, method, uid))
    // 正在畫面上的環節改成接力時，重新進入一次才會換成接力畫面
    if (step.id === current.activeStepId) void activate(step.id)
  }

  /** 所有抽獎環節一起切換：輪到之前要不要列在大螢幕 */
  const showAll = (show: boolean) => {
    const current = useStore.getState().flow
    setFlow({ ...current, steps: current.steps.map((step) => (isDrawStep(step) ? { ...step, show } : step)) })
    toast(show ? '大螢幕會列出所有獎項' : '大螢幕不預先顯示獎項，輪到時才出現')
  }

  /** 加回流程時照獎項清單的順序放，不是一律接在最後 */
  const placePrize = (prize: Prize) => {
    const step = prizeStep(prize.id, uid())
    const next = placePrizeStep(useStore.getState().flow, prizes, step)
    setFlow(next)
    toast(`「${prize.name}」排在流程第 ${next.steps.indexOf(step) + 1} 步`)
  }

  const multiGift = (step: FlowStep) => prizes.some((p) => p.id === step.prizeId && isMultiGift(p))
  const isEachGift = (step: FlowStep) => step.kind === 'lottery' && !!step.eachGift && multiGift(step)

  const drawSummary = (step: FlowStep) => {
    const list = prizes.filter((p) => stepPrizeIds(step).includes(p.id))
    if (!list.length) return '還沒選擇獎項'
    const limit = list.reduce((sum, p) => sum + prizeLimit(p), 0)
    const used = list.reduce((sum, p) => sum + (usedCounts[p.id] ?? 0), 0)
    const parts = [list.map((p) => p.name).join('、'), used ? `已抽 ${used}/${limit}` : `${limit} 份`]
    if (step.kind === 'relay') {
      const started = relayView.sessions.find((x) => x.stepId === step.id)
      parts.push(step.relay?.zone == null ? '不分區' : `限 ${zoneLabel(step.relay.zone)}`)
      if (started) parts.push(relayStatus(started, relayView.session?.id === started.id))
    } else {
      parts.push(isEachGift(step) ? `每種獎品分開抽，共 ${list[0].giftItems!.length} 輪` : step.batch ? `每輪 ${step.batch} 位` : '一次抽完')
    }
    return parts.join(' · ')
  }

  const moveStep = (index: number, delta: -1 | 1) => {
    const next = index + delta
    if (next < 0 || next >= flow.steps.length) return
    const steps = [...flow.steps]
    ;[steps[index], steps[next]] = [steps[next], steps[index]]
    setFlow({ ...flow, steps })
  }

  const openInlineInsert = (stepId: string) => {
    if (insertAnchorId === stepId) {
      setInsertAnchorId(null)
      return
    }
    const suggested = unplacedPrizes(useStore.getState().flow, prizes)[0]
    setInsertAnchorId(stepId)
    setInsertPlacement('after')
    setInsertKind('lottery')
    setInsertPrizeId(suggested?.id ?? '')
    setInsertTitle('')
    setInsertExtra(false)
    setInsertDeckId(reusableDecks[0]?.id ?? '')
    setInsertDeckPage(1)
  }

  const switchInlineKind = (kind: InlineInsertKind) => {
    setInsertKind(kind)
    if (kind === 'lottery') {
      setInsertTitle('')
    } else if (kind === 'interlude') {
      setInsertTitle('接下來更精彩')
    } else if (kind === 'reuse') {
      setInsertDeckId((prev) => prev || reusableDecks[0]?.id || '')
    }
  }

  const submitInlineInsert = async (anchorIndex: number) => {
    const insertAt = insertPlacement === 'before' ? anchorIndex : anchorIndex + 1
    if (insertKind === 'pptx') {
      inlinePptInput.current?.click()
      return
    }
    if (insertKind === 'reuse') {
      if (!insertDeck) return
      const pageIdx = Math.max(0, Math.min(insertDeck.pages.length - 1, Math.floor(insertDeckPage) - 1))
      const page = insertDeck.pages[pageIdx]
      const [single] = buildSingleSlideSteps(insertDeck.name, [page], insertDeck.pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, insertAt, [single]))
      setInsertAnchorId(null)
      toast(`已插入「${single.title}」（沿用同一份 PPT）`)
      return
    }

    const cleanTitle = insertTitle.trim()
    let step: FlowStep
    if (insertKind === 'lottery') {
      const taken = insertExtra ? null : takePrizeStep(useStore.getState().flow, insertPrizeId || null)
      if (taken) {
        // 已經排在流程裡：整步移過來，保留原本的設定
        const anchor = taken.flow.steps.findIndex((s) => s.id === flow.steps[anchorIndex].id)
        if (anchor < 0) {
          setInsertAnchorId(null)
          return
        }
        setFlow(insertStepsAt(taken.flow, insertPlacement === 'before' ? anchor : anchor + 1, [taken.step]))
        setInsertAnchorId(null)
        toast(`已把「${stepTitle(taken.step, prizes)}」移到這裡`)
        return
      }
      step = { ...prizeStep(insertPrizeId, uid()), prizeId: insertPrizeId || null, title: cleanTitle }
    } else {
      step = newStep('interlude', cleanTitle || '接下來更精彩')
    }
    const current = useStore.getState().flow
    setFlow(insertStepsAt(current, insertAt, [step]))
    setInsertAnchorId(null)
    toast(`已插入「${stepTitle(step, prizes)}」`)
  }

  const handleInlinePptxInsert = async (anchorIndex: number, file: File | undefined) => {
    if (!file) return
    if (storageMode !== 'json') {
      toastError('PPTX 匯入需要使用帶本地服務的 Windows 應用；目前模式可匯入投影片圖片')
      return
    }
    const insertAt = insertPlacement === 'before' ? anchorIndex : anchorIndex + 1
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      const name = file.name.replace(/\.pptx$/i, '')
      addDeck(name, pptxAssetId, pages)
      const singleSteps = buildSingleSlideSteps(name, pages, pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, insertAt, singleSteps))
      setInsertAnchorId(null)
      toast(`已在指定位置插入「${name}」（共 ${singleSteps.length} 張單頁）`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 匯入失敗')
    } finally {
      setBusy(false)
    }
  }

  const reusePresentation = () => {
    if (!reuseDeck || (reuseMode === 'single' && reuseFinished)) return
    const last = reuseDeck.pages.length
    const from = Math.max(1, Math.min(last, Math.floor(reuseFrom) || 1))
    const to = reuseMode === 'single' ? from : Math.max(1, Math.min(last, Math.floor(reuseTo) || last))
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const pickedPages = reuseDeck.pages.slice(lo - 1, hi)
    const stepsToAdd = buildSingleSlideSteps(reuseDeck.name, pickedPages, reuseDeck.pptxAssetId, uid, true)
    const current = useStore.getState().flow
    setFlow(insertStepsAt(current, current.steps.length, stepsToAdd))
    toast(
      stepsToAdd.length === 1
        ? `已加入「${stepsToAdd[0].title}」`
        : `已按單頁加入「${reuseDeck.name}」第 ${lo}–${hi} 頁（共 ${stepsToAdd.length} 張）`,
    )
    if (reuseMode === 'single') {
      setReuseFrom(Math.min(last, from + 1))
      setReuseFinished(from === last)
    } else {
      setShowReuse(false)
    }
  }

  useEffect(() => {
    if (!active || !nativeDeck) return
    const deck = flow.decks?.find((item) => item.pptxAssetId === nativeDeck)
    if (deck) {
      setPlayerDeckId(deck.id)
      setPlayerPage(nativePageOf(active, flow.slideIndex))
    }
  }, [active?.id, nativeDeck, flow.slideIndex, flow.decks])

  /** 直接匯入完整 PPT 流程：自動切成一張一張的獨立流程頁，所有頁共享同一份 PPT 原檔案 */
  const handlePptx = async (file: File | undefined) => {
    if (!file) return
    if (storageMode !== 'json') {
      toastError('PPTX 匯入需要使用帶本地服務的 Windows 應用；目前模式可匯入投影片圖片')
      return
    }
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      const name = file.name.replace(/\.pptx$/i, '')
      addDeck(name, pptxAssetId, pages)
      const singleSteps = buildSingleSlideSteps(name, pages, pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, current.steps.length, singleSteps))
      setOpenPages(null)
      setInsertAnchorId(null)
      toast(`已匯入完整 PPT「${name}」並切分為 ${singleSteps.length} 張單頁，可在任意頁下方直接插入抽獎或過場`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 匯入失敗')
    } finally {
      setBusy(false)
    }
  }

  /** 相容歷史多頁 PPT 環節內的拆分插入 */
  const handleInsertFlowInStep = async (targetStepId: string, splitAtSelectedIndex: number, draft: InsertFlowDraft) => {
    let inserted: FlowStep
    if (draft.kind === 'pptx') {
      if (storageMode !== 'json') {
        toastError('PPTX 匯入需要使用帶本地服務的 Windows 應用；目前模式可匯入投影片圖片')
        return
      }
      setBusy(true)
      try {
        const { slideAssetIds, pptxAssetId } = await uploadPresentation(draft.file)
        const pages = pptxPages(slideAssetIds, pptxAssetId)
        const name = draft.file.name.replace(/\.pptx$/i, '')
        inserted = newStep('slides', name, slideAssetIds, null, pptxAssetId, pages)
        addDeck(name, pptxAssetId, pages)
      } catch (error) {
        toastError(error instanceof Error ? error.message : 'PPTX 匯入失敗')
        return
      } finally {
        setBusy(false)
      }
    } else if (draft.kind === 'lottery') {
      const taken = takePrizeStep(useStore.getState().flow, draft.prizeId)
      if (taken) setFlow(taken.flow)
      inserted = taken?.step ?? { ...prizeStep(draft.prizeId ?? '', uid()), prizeId: draft.prizeId, title: draft.title }
    } else if (draft.kind === 'interlude') {
      inserted = newStep('interlude', draft.title)
    } else {
      inserted = newStep('slides', draft.title, [], null, null, [])
    }

    const current = useStore.getState().flow
    const { flow: nextFlow, focusStepId } = insertStepInSlideStep(current, targetStepId, splitAtSelectedIndex, inserted, uid)
    setFlow(nextFlow)
    setOpenPages(focusStepId)
    toast(`已插入「${stepTitle(inserted, prizes)}」`)
  }

  /** 第二輪想用同一份 PPT 的另外幾頁：往已有環節裡追加，不再新建環節 */
  const handleAppendPptx = async (stepId: string, file: File) => {
    if (storageMode !== 'json') {
      toastError('PPTX 匯入需要使用帶本地服務的 Windows 應用；目前模式可匯入投影片圖片')
      return
    }
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      appendPagesToStep(stepId, pages, pptxAssetId)
      addDeck(file.name.replace(/\.pptx$/i, ''), pptxAssetId, pages)
      toast(`已追加 ${pages.length} 頁到本環節`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 匯入失敗')
    } finally {
      setBusy(false)
    }
  }

  const handleAppendImages = async (stepId: string, files: File[]) => {
    if (!files.length) return
    setBusy(true)
    const saved: FlowSlidePage[] = []
    try {
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const file of sorted) {
        if (!file.type.startsWith('image/')) throw new Error(`${file.name} 不是圖片`)
        const asset = await saveAsset(file)
        if (!asset) throw new Error(`${file.name} 儲存失敗`)
        saved.push({ assetId: asset.id, pptxAssetId: null, pptxPage: null })
      }
      appendPagesToStep(stepId, saved, null)
      toast(`已追加 ${saved.length} 頁到本環節`)
    } catch (error) {
      await Promise.all(saved.map((page) => removeAsset(page.assetId)))
      toastError(error instanceof Error ? error.message : '圖片匯入失敗')
    } finally {
      setBusy(false)
    }
  }

  /** 匯入投影片圖片同樣按單張切分，方便在任意兩張圖片間插入抽獎 */
  const handleImages = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    const ids: string[] = []
    try {
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const file of sorted) {
        if (!file.type.startsWith('image/')) throw new Error(`${file.name} 不是圖片`)
        const saved = await saveAsset(file)
        if (!saved) throw new Error(`${file.name} 儲存失敗`)
        ids.push(saved.id)
      }
      const pages = pptxPages(ids, null)
      const baseTitle = sorted[0].name.replace(/\.[^.]+$/, '')
      const singleSteps = buildSingleSlideSteps(baseTitle, pages, null, uid, false)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, current.steps.length, singleSteps))
      toast(`已匯入 ${singleSteps.length} 張單頁投影片圖片`)
    } catch (error) {
      await Promise.all(ids.map((id) => removeAsset(id)))
      toastError(error instanceof Error ? error.message : '圖片匯入失敗')
    } finally {
      setBusy(false)
    }
  }

  const unplaced = unplacedPrizes(flow, prizes)

  const flowEditor = (
    <Section title="現場流程" sub="RUN OF SHOW">
      <p className="flow-help">
        「獎項設定」裡的獎項會自動排在這裡，用 ↑ ↓ 調整順序，並選擇每個獎項的抽法。
        要在 PPT 中間抽獎，點那一頁的「＋ 插入」選獎項，就會把它移到那裡。
        最後一步是抽獎結束頁，固定排在最後，標題可以改，不需要可以刪掉。
        匯入的 PPT 會切成一頁一步，共用同一個 PowerPoint 放映視窗，動畫照常播放；中間插入抽獎時會先收到後台，抽完再接著播。
      </p>
      <div className="flow-toolbar">
        <input ref={pptInput} type="file" accept=".pptx" hidden onChange={(e) => { void handlePptx(e.target.files?.[0]); e.target.value = '' }} />
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { void handleImages(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => pptInput.current?.click()}>
          {busy ? '匯入中…' : '＋ 匯入完整 PPT 流程'}
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => imageInput.current?.click()}>
          ＋ 匯入投影片圖片
        </button>
        <button type="button" className="btn btn-outline" disabled={busy || reusableDecks.length === 0} onClick={() => setShowReuse((open) => !open)}>
          ＋ 沿用已匯入 PPT
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => {
          const prize = unplacedPrizes(useStore.getState().flow, prizes)[0]
          if (prize) return placePrize(prize)
          const step = { ...prizeStep('', uid()), prizeId: null }
          append(step)
          setOpenDraw(step.id)
          toast('所有獎項都已排入，這一步是加抽的一輪，請選擇獎項')
        }}>
          ＋ 抽獎環節
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => append(newStep('interlude', '接下來更精彩'))}>
          ＋ 過場頁
        </button>
        {!flow.steps.some((step) => step.kind === 'ending') && (
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => append(endingStep())}>
            ＋ 抽獎結束頁
          </button>
        )}
      </div>

      <div className="flow-prize-bar">
        <span>大螢幕的獎項清單</span>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => showAll(true)}>全部顯示</button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => showAll(false)}>全部隱藏</button>
        <small>開場前的待機畫面會列出全部獎項；開始抽之後，隱藏的獎項輪到時才出現。</small>
      </div>
      {unplaced.length > 0 && (
        <div className="flow-prize-bar" role="status">
          <span>尚未排入流程，今晚不會抽到</span>
          {unplaced.map((prize) => (
            <button key={prize.id} type="button" className="btn btn-outline btn-sm" onClick={() => placePrize(prize)}>＋ {prize.name}</button>
          ))}
        </div>
      )}

      {showReuse && reuseDeck && (
        <form className="flow-reuse" onSubmit={(e) => { e.preventDefault(); reusePresentation() }}>
          <label>已有 PPT
            <select aria-label="選擇要沿用的 PPT" value={reuseDeck.id} onChange={(e) => {
              setReuseDeckId(e.target.value)
              setReuseFrom(1)
              setReuseTo(reusableDecks.find((deck) => deck.id === e.target.value)?.pages.length ?? 1)
              setReuseFinished(false)
            }}>
              {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 頁）</option>)}
            </select>
          </label>
          <div className="flow-reuse-modes" role="group" aria-label="PPT 沿用方式">
            <button type="button" className={`chip${reuseMode === 'single' ? ' on' : ''}`} aria-pressed={reuseMode === 'single'} onClick={() => { setReuseMode('single'); setReuseFinished(false) }}>單頁連續新增</button>
            <button type="button" className={`chip${reuseMode === 'range' ? ' on' : ''}`} aria-pressed={reuseMode === 'range'} onClick={() => { setReuseMode('range'); setReuseTo(reuseDeck.pages.length); setReuseFinished(false) }}>多頁範圍（切單頁）</button>
          </div>
          <label>{reuseMode === 'single' ? '播放第' : '從第'}
            <input type="number" min={1} max={reuseDeck.pages.length} step={1} value={reuseFrom} aria-label={reuseMode === 'single' ? '沿用頁碼' : '沿用起始頁'} onChange={(e) => { setReuseFrom(Number(e.target.value) || 1); setReuseFinished(false) }} />
            {reuseMode === 'single' && '頁'}
          </label>
          {reuseMode === 'range' && <label>到第
            <input type="number" min={1} max={reuseDeck.pages.length} value={reuseTo} aria-label="沿用結束頁" onChange={(e) => setReuseTo(Number(e.target.value) || 1)} />頁
          </label>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={reuseMode === 'single' && reuseFinished}>
            {reuseMode === 'range' ? '按單頁加入流程' : reuseFinished ? '已新增到最後一頁' : `＋ 新增第 ${reuseFrom} 頁`}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowReuse(false)}>收起</button>
          <p className="flow-reuse-hint" role="status">
            {reuseMode === 'range'
              ? '所選範圍內的每一頁都會作為獨立單頁加入流程，且沿用同一份源 PPT 檔案。'
              : reuseFinished ? '最後一頁已加入流程。修改頁碼可再次新增指定頁。' : '每次只新增一頁，新增後自動選中下一頁；可用 Enter 鍵連續新增。'}
          </p>
        </form>
      )}

      {flow.steps.length === 0 ? (
        <div className="flow-empty">流程是空的。點上面的獎項把它排進來，或匯入 PPT。</div>
      ) : (
        <ol className="flow-list">
          {flow.steps.map((step, index) => {
            const isSingleSlide = step.kind === 'slides' && step.slideAssetIds.length === 1
            const isMultiSlide = step.kind === 'slides' && step.slideAssetIds.length > 1
            const origPage = isSingleSlide && step.pptxAssetId ? nativePageOf(step, 0) : null
            const isInsertOpen = insertAnchorId === step.id
            return (
              <li
                key={step.id}
                className={`flow-item${step.id === flow.activeStepId ? ' active' : ''}${step.kind === 'lottery' || step.kind === 'relay' ? ' kind-lottery' : ''}${step.kind === 'interlude' || step.kind === 'ending' ? ' kind-interlude' : ''}`}
              >
                <span className="flow-number">{String(index + 1).padStart(2, '0')}</span>
                <span className={`flow-kind kind-${step.kind === 'relay' ? 'lottery' : step.kind === 'ending' ? 'interlude' : step.kind}`}>
                  {origPage ? `P${origPage}` : KIND_LABELS[step.kind]}
                </span>
                <div className={`flow-fields${isDrawStep(step) ? ' is-draw' : ''}`}>
                  {isSingleSlide && (
                    <StepThumb assetId={step.slideAssetIds[0]} alt={step.title || `第 ${index + 1} 步`} />
                  )}
                  <input
                    aria-label={`第 ${index + 1} 步標題`}
                    value={step.title}
                    placeholder={step.kind === 'ending' ? DEFAULT_ENDING_TITLE : stepTitle({ ...step, title: '' }, prizes)}
                    maxLength={40}
                    onChange={(e) => patchStep(step.id, { title: e.target.value })}
                  />
                  {step.kind === 'slides' && !isSingleSlide && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenPages(openPages === step.id ? null : step.id)}>
                      選頁 {step.slideAssetIds.length}/{sourcePagesOf(step).length}
                    </button>
                  )}
                  {isMultiSlide && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      title="把這一多頁 PPT 環節展開為一張一張的獨立流程頁"
                      onClick={() => {
                        const current = useStore.getState().flow
                        setFlow(expandStepToSingleSlides(current, step.id, uid))
                        if (openPages === step.id) setOpenPages(null)
                        toast(`已拆分為 ${step.slideAssetIds.length} 張單頁流程`)
                      }}
                    >
                      拆成單頁
                    </button>
                  )}
                  {isMultiSlide && (
                    <label className="flow-start-page">投放從第
                      <select aria-label={`${step.title}投放頁碼`} value={startIndexOf(step) + 1} onChange={(e) => patchStepState(step.id, { startSlideIndex: Number(e.target.value) - 1 })}>
                        {step.slideAssetIds.map((_, page) => <option key={page} value={page + 1}>{page + 1}</option>)}
                      </select>頁
                    </label>
                  )}
                  {step.kind === 'slides' && step.pptxAssetId && (
                    nativeDeckOf(step)
                      ? (
                        <label className="flow-mode">
                          <input type="checkbox" checked={!!step.nativePlayback} onChange={(e) => {
                            const enabled = e.target.checked
                            const deck = nativeDeckOf(step)
                            if (!deck) return
                            patchStep(step.id, { nativePlayback: enabled })
                            if (step.id === flow.activeStepId && storageMode === 'json') {
                              void (async () => {
                                try {
                                  if (enabled) {
                                    await controlPresentation('start', deck, nativePageOf(step, flow.slideIndex))
                                    setNativeRunning(true)
                                  } else {
                                    await controlPresentation('pause', deck)
                                    await setDisplayTarget('slides')
                                    setNativeRunning(false)
                                    setNativeClick(null)
                                  }
                                } catch (error) { toastError(error instanceof Error ? error.message : '放映模式切換失敗') }
                              })()
                            }
                          }} /> 保留動畫
                        </label>
                      )
                      : <small title="本環節混了多份來源或圖片頁，原生放映無法定位頁碼">多來源 · 靜態播放</small>
                  )}
                  {isDrawStep(step) && (() => {
                    const started = relayView.sessions.some((x) => x.stepId === step.id)
                    const missing = !stepPrizeIds(step).length
                    return (
                      <>
                        <select
                          aria-label={`${stepTitle(step, prizes)}的抽法`}
                          value={step.relay?.order ?? (isEachGift(step) ? 'each' : 'normal')}
                          disabled={started || missing || cueBusy || (phase === 'rolling' && step.id === flow.activeStepId)}
                          title={started ? '這場接力已經開始，要先在設定裡清除進度才能改抽法' : undefined}
                          onChange={(e) => changeMethod(step, e.target.value as DrawMethod)}
                        >
                          {METHODS.filter((m) => m.key !== 'each' || multiGift(step)).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                        </select>
                        <button
                          type="button"
                          className={`btn btn-sm ${step.show ? 'btn-outline' : 'btn-ghost'}`}
                          aria-pressed={!!step.show}
                          title={step.show ? '開始抽之後，輪到之前也列在大螢幕的獎項清單' : '開始抽之後，輪到時才出現在大螢幕'}
                          onClick={() => patchStepState(step.id, { show: !step.show })}
                        >
                          {step.show ? '大螢幕：顯示' : '大螢幕：隱藏'}
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={openDraw === step.id} onClick={() => setOpenDraw(openDraw === step.id ? null : step.id)}>
                          {openDraw === step.id ? '收起' : '設定'}
                        </button>
                        <small className={missing ? 'gift-warn flow-draw-summary' : 'flow-draw-summary'}>{drawSummary(step)}</small>
                      </>
                    )
                  })()}
                </div>
                <div className="flow-item-actions">
                  {step.kind !== 'ending' && <button
                    type="button"
                    className={`btn btn-sm ${isInsertOpen ? 'btn-primary' : 'btn-outline'}`}
                    disabled={busy}
                    onClick={() => openInlineInsert(step.id)}
                  >
                    {isInsertOpen ? '收起' : '＋ 插入'}
                  </button>}
                  <button type="button" className="btn btn-outline btn-sm" disabled={phase === 'rolling' || cueBusy || (step.kind === 'slides' && !step.slideAssetIds.length)} onClick={() => void activate(step.id, startIndexOf(step))}>投放</button>
                  {step.kind !== 'ending' && <>
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`上移${stepTitle(step, prizes)}`} disabled={index === 0} onClick={() => moveStep(index, -1)}>↑</button>
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`下移${stepTitle(step, prizes)}`} disabled={!flow.steps[index + 1] || flow.steps[index + 1].kind === 'ending'} onClick={() => moveStep(index, 1)}>↓</button>
                  </>}
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`刪除${stepTitle(step, prizes)}`} disabled={cueBusy || (phase === 'rolling' && step.id === flow.activeStepId)} onClick={() => {
                    const deck = nativeDeckOf(step) ?? step.pptxAssetId
                    if (step.id === flow.activeStepId && deck && step.nativePlayback) {
                      void controlPresentation('pause', deck).catch(() => {})
                    }
                    if (step.id === flow.activeStepId && storageMode === 'json') void setDisplayTarget('stage').catch(() => {})
                    if (step.id === openPages) setOpenPages(null)
                    if (step.id === insertAnchorId) setInsertAnchorId(null)
                    setFlow({ ...flow, steps: flow.steps.filter((item) => item.id !== step.id), activeStepId: flow.activeStepId === step.id ? null : flow.activeStepId })
                  }}>✕</button>
                </div>

                {isInsertOpen && (
                  <form
                    className="flow-insert-bar flow-inline-insert"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void submitInlineInsert(index)
                    }}
                  >
                    <input
                      ref={inlinePptInput}
                      type="file"
                      accept=".pptx"
                      hidden
                      onChange={(e) => {
                        void handleInlinePptxInsert(index, e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                    <div className="flow-reuse-modes" role="group" aria-label="插入位置">
                      <button type="button" className={`chip${insertPlacement === 'after' ? ' on' : ''}`} aria-pressed={insertPlacement === 'after'} onClick={() => setInsertPlacement('after')}>
                        插在第 {index + 1} 步下方
                      </button>
                      <button type="button" className={`chip${insertPlacement === 'before' ? ' on' : ''}`} aria-pressed={insertPlacement === 'before'} onClick={() => setInsertPlacement('before')}>
                        插在第 {index + 1} 步上方
                      </button>
                    </div>
                    <div className="flow-reuse-modes" role="group" aria-label="插入流程型別">
                      <button type="button" className={`chip${insertKind === 'lottery' ? ' on' : ''}`} aria-pressed={insertKind === 'lottery'} onClick={() => switchInlineKind('lottery')}>抽獎環節</button>
                      <button type="button" className={`chip${insertKind === 'interlude' ? ' on' : ''}`} aria-pressed={insertKind === 'interlude'} onClick={() => switchInlineKind('interlude')}>過場頁</button>
                      <button type="button" className={`chip${insertKind === 'pptx' ? ' on' : ''}`} aria-pressed={insertKind === 'pptx'} onClick={() => switchInlineKind('pptx')}>匯入新 PPT</button>
                      {reusableDecks.length > 0 && (
                        <button type="button" className={`chip${insertKind === 'reuse' ? ' on' : ''}`} aria-pressed={insertKind === 'reuse'} onClick={() => switchInlineKind('reuse')}>沿用 PPT 單頁</button>
                      )}
                    </div>
                    {insertKind === 'lottery' && (
                      <label>獎項
                        <select
                          aria-label="插入抽獎的獎項"
                          value={insertPrizeId}
                          disabled={busy}
                          onChange={(e) => {
                            const nextId = e.target.value
                            setInsertPrizeId(nextId)
                          }}
                        >
                          <option value="">暫不指定</option>
                          {prizes.map((prize) => {
                            const at = flow.steps.findIndex((s) => s.id === stepOfPrize(flow, prize.id)?.id)
                            return <option key={prize.id} value={prize.id}>{prize.name}（{prizeLimit(prize)} 份{at >= 0 ? `，目前在第 ${at + 1} 步` : ''}）</option>
                          })}
                        </select>
                      </label>
                    )}
                    {insertKind === 'lottery' && insertPrizeId && stepOfPrize(flow, insertPrizeId) && (
                      <label className="flow-mode">
                        <input type="checkbox" checked={insertExtra} onChange={(e) => setInsertExtra(e.target.checked)} /> 保留原位置，這裡再抽一輪
                      </label>
                    )}
                    {insertKind === 'reuse' && insertDeck && (
                      <>
                        <label>PPT
                          <select
                            aria-label="沿用已有 PPT"
                            value={insertDeck.id}
                            onChange={(e) => {
                              setInsertDeckId(e.target.value)
                              setInsertDeckPage(1)
                            }}
                          >
                            {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 頁）</option>)}
                          </select>
                        </label>
                        <label>第
                          <input
                            type="number"
                            className="flow-insert-page-num"
                            min={1}
                            max={insertDeck.pages.length}
                            value={insertDeckPage}
                            aria-label="沿用 PPT 頁碼"
                            onChange={(e) => setInsertDeckPage(Number(e.target.value) || 1)}
                          />頁
                        </label>
                      </>
                    )}
                    {insertKind === 'interlude' && (
                      <label>標題
                        <input
                          className="flow-insert-title"
                          aria-label="插入環節標題"
                          value={insertTitle}
                          maxLength={40}
                          disabled={busy}
                          onChange={(e) => setInsertTitle(e.target.value)}
                        />
                      </label>
                    )}
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                      {busy ? '處理中…' : insertKind === 'pptx' ? '選擇 PPTX 並插入' : '確認插入'}
                    </button>
                  </form>
                )}

                {isDrawStep(step) && openDraw === step.id && (
                  <DrawStepEditor
                    step={step}
                    steps={flow.steps}
                    onPatch={(patch) => patchStep(step.id, patch)}
                    onRelay={(relay) => setFlow(setRelayConfig(useStore.getState().flow, step.id, relay, uid))}
                  />
                )}

                {step.kind === 'slides' && !isSingleSlide && openPages === step.id && (
                  <FlowPageEditor
                    step={step}
                    decks={flow.decks ?? []}
                    prizes={prizes}
                    busy={busy}
                    onPatch={(patch) => patchStepState(step.id, patch)}
                    onInsertFlow={(pos, draft) => handleInsertFlowInStep(step.id, pos, draft)}
                    onImportPptx={(file) => void handleAppendPptx(step.id, file)}
                    onImportImages={(files) => void handleAppendImages(step.id, files)}
                    onClose={() => setOpenPages(null)}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )

  return (
    <>
      <Section title="播放控制台" sub="LIVE CUE">
        {playerDeck && (
          <form className="flow-reuse flow-direct-player" onSubmit={(e) => {
            e.preventDefault()
            playDeckPage(playerDeck, playerPageValue)
          }}>
            <label>直接播放 PPT
              <select aria-label="直接播放的 PPT" value={playerDeck.id} disabled={cueBusy} onChange={(e) => { setPlayerDeckId(e.target.value); setPlayerPage(1) }}>
                {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 頁）</option>)}
              </select>
            </label>
            <label>原始第
              <select className="flow-direct-page" aria-label="直接播放原始頁碼" value={playerPageValue} disabled={cueBusy} onChange={(e) => setPlayerPage(Number(e.target.value))}>
                {playerDeck.pages.map((page, index) => <option key={page.assetId} value={page.pptxPage ?? index + 1}>{page.pptxPage ?? index + 1}</option>)}
              </select>頁
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={phase === 'rolling' || cueBusy}>播放 / 跳到此頁</button>
            <p className="flow-reuse-hint">直接控制整份已匯入 PPT，不新增流程環節。開啟一次後，可在同一視窗自由跳頁，動畫繼續由 PowerPoint 播放。</p>
          </form>
        )}
        <div className="flow-live">
          <div>
            <small>目前大螢幕</small>
            <strong>{active ? stepTitle(active, prizes) : '抽獎大螢幕'}</strong>
            <span>
              {active?.kind === 'slides'
                ? `${active.nativePlayback ? `原 PPT 第 ${nativePageOf(active, flow.slideIndex)} 頁` : ''}${active.slideAssetIds.length > 1 ? `${active.nativePlayback ? ' · ' : ''}${activeIndex < 0 ? '整份 PPT' : '本環節'} ${flow.slideIndex + 1} / ${active.slideAssetIds.length} 頁` : (active.nativePlayback ? '' : '單頁圖片')}${nativeRunning && nativeClick?.count ? ` · 動畫 ${nativeClick.index}/${nativeClick.count}` : ''}`
                : active?.kind === 'lottery'
                  ? `抽獎 · ${prizes.find((p) => p.id === active.prizeId)?.name ?? '未選擇獎項'}`
                  : active?.kind === 'relay'
                    ? `接力抽獎 · ${relayStatus(relayView.sessions.find((x) => x.stepId === active.id), relayView.session?.stepId === active.id)}`
                    : active?.kind === 'interlude' ? '過場畫面' : active?.kind === 'ending' ? '抽獎結束頁' : relayView.session ? `接力抽獎 · ${relayView.session.title}` : start.step && start.step.id !== flow.steps[0]?.id ? `上次進行到第 ${flow.steps.indexOf(start.step) + 1} 步「${stepTitle(start.step, prizes)}」` : '尚未開始流程'}
            </span>
          </div>
          <div className="flow-live-actions">
            <button type="button" className="btn btn-outline" disabled={phase === 'rolling' || cueBusy || activeIndex <= 0} onClick={() => changeStep(-1)}>← 上一環節</button>
            {active?.kind === 'slides' && (
              <>
                {active.slideAssetIds.length > 1 && (
                  <label className="flow-page-picker">{active.nativePlayback ? '跳到原始第' : '跳到第'}
                    <select aria-label="選擇投影片頁碼" value={flow.slideIndex + 1} disabled={cueBusy} onChange={(e) => {
                      const page = Number(e.target.value)
                      if (activeIndex >= 0) patchStepState(active.id, { startSlideIndex: page - 1 })
                      void activate(active.id, page - 1)
                    }}>
                      {active.slideAssetIds.map((_, index) => <option key={index} value={index + 1}>{active.nativePlayback ? nativePageOf(active, index) : index + 1}</option>)}
                    </select>頁
                  </label>
                )}
                <button type="button" className="btn btn-outline" disabled={cueBusy || (!active.nativePlayback && flow.slideIndex <= 0 && activeIndex <= 0)} onClick={() => void turnSlide(-1)}>上一動畫 / 頁</button>
                <button type="button" className="btn btn-primary" disabled={cueBusy} onClick={() => void turnSlide(1)}>下一動畫 / 頁 →</button>
              </>
            )}
            <button type="button" className="btn btn-primary" disabled={phase === 'rolling' || cueBusy || (active ? activeIndex < 0 || !flow.steps[activeIndex + 1] : !flow.steps.length)} onClick={() => changeStep(1)}>{active ? advanceLabel(flow.steps[activeIndex + 1]) : start.label}</button>
            <button type="button" className="btn btn-ghost" disabled={phase === 'rolling' || cueBusy || !active} onClick={() => void activate(null)}>返回抽獎</button>
          </div>
        </div>
        <p className="hint">{active?.kind === 'slides' && active.nativePlayback ? (nativeRunning ? 'PowerPoint 正在原生放映：可用遙控器或方向鍵逐步播放動畫，同源單頁間連續翻頁不會重開視窗。' : '原生放映已收起，目前顯示靜態預覽；點選“播放 / 跳到此頁”或環節的“投放”恢復。') : '圖片播放可在大螢幕用 ← / → 翻頁。'} 切換抽獎環節會自動選中獎項；接力抽獎沒抽完就切換時會先提醒，並保留進度。</p>
      </Section>
      {flowEditor}
    </>
  )
}
