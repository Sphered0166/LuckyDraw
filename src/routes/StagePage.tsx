import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { useRelaySession, useRelaySync } from '../store/relay'
import { useDrawItems, usePool, useCurrentPrize, useEffectiveBatch, useGiftOnTurn, useUsedCounts } from '../hooks/useLottery'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { useBgm } from '../hooks/useBgm'
import { reloadFromSource, useStorage } from '../lib/persist'
import { activeFlowStep, advanceLabel, startIndexOf, stepOfPrize, stepTitle } from '../lib/flow'
import { canMoveOn, isStandby, isUnassignedDraw } from '../lib/flowAdvance'
import { useFlowAdvance } from '../hooks/useFlowAdvance'
import { cueFlowStep, prepareDraw } from '../lib/flowCue'
import { eventsUrl, setDisplayTarget } from '../lib/api'
import { backgroundStyle } from '../lib/theme'
import { playSfx, unlockAudio } from '../lib/audio'
import { sample } from '../lib/random'
import { RelayArena } from '../components/RelayArena'
import { StageEnding } from '../components/StageEnding'
import { StageSchedule } from '../components/StageSchedule'
import { EmptySeat, PersonCard } from '../components/PersonCard'
import { Confetti, type ConfettiTier } from '../components/Confetti'
import { BUILTIN_EFFECT_VIDEOS, effectivePrizeTier, resolvePrizeEffect } from '../lib/prizeEffect'
import { computeStageWallLayout, stageWallCapacity, type StageWallLayout } from '../lib/stageLayout'
import { useShowcasePages } from '../hooks/useShowcasePages'
import { ShowcasePager } from '../components/ShowcasePager'
import { toast } from '../components/Toast'
import { giftLabel, giftProgress, isMultiGift, nextGifts, winnerOf } from '../lib/gifts'
import type { Person, Winner } from '../store/types'

function wallStyleFromLayout(layout: StageWallLayout | null): CSSProperties | undefined {
  if (!layout) return undefined
  return {
    '--avatar-size': `${layout.avatarSize}px`,
    '--card-width': `${layout.cardWidth}px`,
    '--wall-gap-x': `${layout.gapX}px`,
    '--wall-gap-y': `${layout.gapY}px`,
    '--dept-font-size': `${layout.deptFontSize}px`,
    '--id-font-size': `${layout.idFontSize}px`,
    '--gift-font-size': `${layout.giftFontSize}px`,
    '--dept-margin-top': `${layout.deptMarginTop}px`,
    maxWidth: `${layout.wallMaxWidth}px`,
  } as CSSProperties
}

/**
 * 席位密度分檔。閾值與 stage.css 裡的 `--avatar-size` 檔位是同一套，改一邊必須改另一邊。
 * 目標：30 人（三等獎滿額）排成 3 行 × 每行 10 個。
 */
function densityOf(n: number): 'l' | 'm' | 's' | 'xs' | 'xxs' {
  if (n <= 6) return 'l'
  if (n <= 12) return 'm'
  if (n <= 20) return 's'
  if (n <= 36) return 'xs'
  return 'xxs'
}

/**
 * 舞台中央的名字牆最多排出幾張卡（實際還會再縮到不用捲動的張數）。
 * 一輪抽很多人（例如一千位）時，滾動與待機只排出一部分做效果；
 * 完整的得主名單在揭曉後的全螢幕名單分頁顯示（見 useShowcasePages）。
 */
const WALL_PREVIEW_MAX = 60
/** 控制台與手機遙控翻頁的最短間隔 */
const REMOTE_TURN_GAP_MS = 250

export default function StagePage() {
  /* ---------------- 資料 ---------------- */
  const copy = useStore((s) => s.copy)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const people = useStore((s) => s.people)
  const background = useStore((s) => s.background)
  const draw = useStore((s) => s.draw)
  const audio = useStore((s) => s.audio)
  const batch = useStore((s) => s.batch)
  const flow = useStore((s) => s.flow)
  const selectedPrizeId = useStore((s) => s.selectedPrizeId)
  const stepBatch = useStore((s) => s.stepBatch)
  const updateDraw = useStore((s) => s.updateDraw)
  const syncBatchToPrize = useStore((s) => s.syncBatchToPrize)
  const rosterHasId = useStore((s) => s.roster.hasId)

  const usedCounts = useUsedCounts()
  const prize = useCurrentPrize()
  const pool = usePool(prize)
  const effectiveBatch = useEffectiveBatch()
  const giftOnTurn = useGiftOnTurn()

  /* ---------------- 即時會話 ---------------- */
  const init = useLive((s) => s.init)
  const phase = useLive((s) => s.snapshot.phase)
  const snapshot = useLive((s) => s.snapshot)
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const storageMode = useStorage((s) => s.mode)
  const flowStep = activeFlowStep(flow)
  const items = useDrawItems()
  /** 抽獎環節還沒選獎項：沒有東西可抽，不能拿上一個獎項來抽 */
  const unassigned = isUnassignedDraw(flowStep)
  /** 流程走到抽獎結束頁 */
  const ending = phase === 'idle' && flowStep?.kind === 'ending'
  /** 流程還沒開始，或剛離開某個環節：不預告任何獎項，等主持人推進流程 */
  const standby = isStandby(phase, flowStep, !!stepOfPrize(flow, selectedPrizeId))

  useEffect(() => init('stage'), [init])
  useRelaySync()
  const relay = useRelaySession()

  // 同機清空由會話廣播即時送達；跨裝置由 SSE 通知，輪詢資料變化作為斷線備援。
  useEffect(() => {
    if (storageMode !== 'json' || typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl())
    const onClear = () => resetLive()
    const onFlow = () => { void reloadFromSource() }
    source.addEventListener('records-cleared', onClear)
    source.addEventListener('flow-changed', onFlow)
    return () => {
      source.removeEventListener('records-cleared', onClear)
      source.removeEventListener('flow-changed', onFlow)
      source.close()
    }
  }, [storageMode, resetLive])

  const previousRecordCount = useRef(records.length)
  useEffect(() => {
    if (previousRecordCount.current > 0 && records.length === 0 && phase !== 'idle') resetLive()
    previousRecordCount.current = records.length
  }, [records.length, phase, resetLive])

  // 遺漏 SSE / 剛開啟舊頁面時，揭曉態必須能在記錄裡找到對應輪次。
  // 留出同步視窗，避免遠端開獎訊息比 JSON 記錄先到時誤判。
  useEffect(() => {
    if (phase !== 'done' || records.some((r) => r.round === snapshot.roundId)) return
    const timer = setTimeout(() => {
      const live = useLive.getState().snapshot
      const savedRecords = useStore.getState().records
      if (live.phase === 'done' && !savedRecords.some((r) => r.round === live.roundId)) resetLive()
    }, 3000)
    return () => clearTimeout(timer)
  }, [phase, records, snapshot.roundId, resetLive])

  /* ---------------- 背景音樂 ---------------- */
  const bgm = useBgm(flowStep?.kind === 'slides' || flowStep?.kind === 'interlude')
  const bgUrl = useAssetUrl(background.imageAssetId)

  /* ---------------- 滾動名單 ---------------- */
  // 滾動畫面只能出現有資格抽「正在抽的那個獎項」的人
  const rollingPrize = useMemo(
    () => prizes.find((p) => p.id === snapshot.prizeId) ?? prize,
    [prizes, snapshot.prizeId, prize],
  )
  const rollingPool = usePool(rollingPrize)
  const [rollingNames, setRollingNames] = useState<Person[]>([])

  useEffect(() => {
    if (phase === 'rolling') {
      const n = Math.min(snapshot.batch, rollingPool.length, WALL_PREVIEW_MAX)
      if (n <= 0) {
        setRollingNames([])
        return
      }

      /*
        每個間隔換一批全新的、互不重複的人名。
        曾經為了「不讓整面牆集體閃」改成每 tick 只翻 1/3，結果每張卡要三個間隔
        才換一次，觀感明顯變慢 —— 那個折中撤掉了。
        「花眼」的真根因是入場動畫被反覆重啟（見下面 key={i} 的註釋），與換人節奏無關。
      */
      const tick = () => setRollingNames(sample(rollingPool, n))
      tick()
      const id = setInterval(tick, Math.max(40, draw.rollInterval))

      return () => clearInterval(id)
    }
    if (phase === 'done') {
      // 揭曉態直接從 snapshot.winners 派生展示名單，不再觸發額外一次 setState 重渲染
      return
    }
    // 待機：不預告待抽人員，席位交給「虛位以待」或已抽完獎項的回看名單渲染
    setRollingNames([])
  }, [phase, rollingPool, snapshot.batch, draw.rollInterval, effectiveBatch])

  /* ---------------- 滾動音效 ---------------- */
  const sfxTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (sfxTimer.current) {
      clearInterval(sfxTimer.current)
      sfxTimer.current = null
    }
    if (phase !== 'rolling') return
    if (!audio.sfxEnabled || !draw.soundOnDraw || audio.rollSfx === 'none') return
    // 抽獎過程太密集會刺耳，限速到 ~150ms 一次
    sfxTimer.current = setInterval(() => playSfx(audio.rollSfx, audio.sfxVolume * 0.55), 150)
    return () => {
      if (sfxTimer.current) clearInterval(sfxTimer.current)
      sfxTimer.current = null
    }
  }, [phase, audio.sfxEnabled, audio.rollSfx, audio.sfxVolume, draw.soundOnDraw])

  /* ---------------- 中獎灑金 ---------------- */
  const [confetti, setConfetti] = useState<{ key: number; tier: ConfettiTier }>({ key: 0, tier: 'normal' })
  const latestTierRef = useRef<ConfettiTier>('normal')
  const activePrizeObj = (phase !== 'idle' && snapshot.prizeId
    ? prizes.find((p) => p.id === snapshot.prizeId)
    : prize) ?? prize
  latestTierRef.current = effectivePrizeTier(activePrizeObj)

  useEffect(() => {
    if (phase === 'done') {
      setConfetti((prev) => ({ key: prev.key + 1, tier: latestTierRef.current }))
    }
  }, [phase, snapshot.roundId])

  /* ---------------- 全螢幕 ---------------- */
  const pageRef = useRef<HTMLDivElement>(null)

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await pageRef.current?.requestFullscreen()
    } catch {
      toast('目前視窗不支援全螢幕，請在獨立瀏覽器視窗開啟')
    }
  }, [])

  useEffect(() => {
    const onRemote = () => void toggleFullscreen()
    window.addEventListener('lucky-night:fullscreen', onRemote)
    return () => window.removeEventListener('lucky-night:fullscreen', onRemote)
  }, [toggleFullscreen])

  /* ---------------- 快捷鍵 ---------------- */
  const canDraw = standby || effectiveBatch > 0
  const [stopReady, setStopReady] = useState(false)
  const [autoStopLeft, setAutoStopLeft] = useState(0)

  useEffect(() => {
    if (phase !== 'rolling') {
      setStopReady(false)
      setAutoStopLeft(0)
      return
    }
    const startedAt = Date.now()
    const unlock = setTimeout(() => setStopReady(true), 900)
    if (draw.autoStopSeconds <= 0) return () => clearTimeout(unlock)
    const update = () => setAutoStopLeft(Math.max(0, Math.ceil(draw.autoStopSeconds - (Date.now() - startedAt) / 1000)))
    update()
    const countdown = setInterval(update, 200)
    return () => {
      clearTimeout(unlock)
      clearInterval(countdown)
    }
  }, [phase, snapshot.roundId, draw.autoStopSeconds])

  /**
   * 抽不了的**具體原因**。
   *
   * 之前抽不了時按鈕只是變灰、文字仍寫著「繼續抽獎」，在大螢幕上看起來就像
   * 「抽獎被中斷了」—— 投影現場沒人會去翻管理端，原因必須直接寫在按鈕上。
   */
  const blockReason = useMemo(() => {
    if (canDraw) return ''
    if ((usedCounts[prize.id] ?? 0) >= prizeLimit(prize)) return '本獎項已抽完'
    if (pool.length === 0) return prize.zones ? '沒有可參加此獎項的人' : '所有人都已中過獎'
    return '本輪名額已用盡'
  }, [canDraw, usedCounts, prize, pool.length])

  /**
   * 推進流程要去哪一步：在流程中是下一步；還沒進流程（例如程式剛重開）時照抽獎進度接續。flowTarget 為 null 代表流程已經結束。
   * inFlow：目前環節是不是流程裡的一步（直接播放素材庫的 PPT 時不是）；resuming：從中途接續，不是從第一步開始
   */
  const { target: flowTarget, inFlow, resuming } = useFlowAdvance()
  /** 這個獎項已經抽不了（抽完、沒有人可抽）：按鈕改成推進流程 */
  const moveOn = canMoveOn({ phase, canDraw, step: flowStep, prizeId: prize.id, target: flowTarget })
  const outsideFlow = !inFlow && !flowStep
  const moveOnHint = `按空格鍵或點選，${!outsideFlow ? '進入下一環節' : resuming ? '接續流程' : '開始流程'}`
  const flowLabel = !outsideFlow || flowTarget?.kind === 'ending' ? advanceLabel(flowTarget) : resuming ? '接續流程 →' : '開始流程 →'

  const preparingDraw = useRef(false)
  const handleDraw = useCallback(async () => {
    unlockAudio()
    if (phase === 'rolling') {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (ending) return
    if (!canDraw && !moveOn) {
      toast(`${blockReason} · 可在管理端調大名額或切換獎項`)
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      if (standby || moveOn) {
        if (flowTarget) await cueFlowStep(flowTarget.id, startIndexOf(flowTarget))
        else toast('流程已經結束')
        return
      }
      if (!(await prepareDraw())) return
      // 先存好並取得最新名單與記錄，避免用過期資料抽到已中獎的人
      await reloadFromSource()
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
    } catch (error) {
      toast(error instanceof Error ? error.message : '無法切換到抽獎大螢幕')
    } finally { preparingDraw.current = false }
  }, [phase, ending, standby, moveOn, flowTarget, stopReady, canDraw, blockReason, startDraw, stopDraw, storageMode])

  /** ↑ / ↓ 依流程順序切換抽獎環節（跳過 PPT 與過場） */
  const stepPrize = useCallback((delta: -1 | 1) => {
    if (phase === 'rolling' || !items.length) return
    const current = items.findIndex((item) => item.active)
    const next = current < 0 ? (delta > 0 ? 0 : items.length - 1) : (current + delta + items.length) % items.length
    if (next !== current) void items[next].select()
  }, [phase, items])

  /* ---------------- 抽中後全螢幕名單狀態（同步派生，杜絕 rolling -> done 閃斷 1 幀解除安裝影片） ---------------- */
  const [dismissedRoundId, setDismissedRoundId] = useState<string | null>(null)
  const [manualShowcaseOpen, setManualShowcaseOpen] = useState(false)
  const [showcasePage, setShowcasePage] = useState(0)
  /** 得主名單還有下一頁時翻頁並回傳 true；分頁在下面才算得出來，先留一個位置給快捷鍵用 */
  const nextShowcasePage = useRef<() => boolean>(() => false)

  const closeShowcase = useCallback(() => {
    setManualShowcaseOpen(false)
    if (phase === 'done' && snapshot.roundId) {
      setDismissedRoundId(snapshot.roundId)
    }
  }, [phase, snapshot.roundId])

  const openShowcase = useCallback(() => {
    setShowcasePage(0)
    setDismissedRoundId(null)
    setManualShowcaseOpen(true)
  }, [])

  // 切回待機或開始新一輪滾動時重設手動開啟態與分頁，不影響本輪滾動 -> 揭曉的無縫銜接
  useEffect(() => {
    if (phase === 'idle') {
      setManualShowcaseOpen(false)
      setDismissedRoundId(null)
      setShowcasePage(0)
    } else if (phase === 'rolling') {
      setManualShowcaseOpen(false)
      setShowcasePage(0)
    } else if (phase === 'done') {
      setShowcasePage(0)
    }
  }, [phase, snapshot.roundId])

  useEffect(() => {
    setManualShowcaseOpen(false)
    setShowcasePage(0)
  }, [selectedPrizeId])

  const autoShowcaseForDone =
    phase === 'done'
    && snapshot.winners.length > 0
    && dismissedRoundId !== snapshot.roundId
  const showcaseOpen = autoShowcaseForDone || manualShowcaseOpen

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.matches('input,textarea,select') || target.isContentEditable)) return
      if (target?.matches('button')) return
      if (e.key.toLowerCase() === 'f' && !e.repeat) void toggleFullscreen()
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (!e.repeat) stepPrize(e.key === 'ArrowUp' ? -1 : 1)
      }
      if (relay) return // 其餘按鍵由接力抽獎畫面處理
      if (e.key === 'Escape' && showcaseOpen && phase !== 'rolling') {
        e.preventDefault()
        closeShowcase()
        return
      }
      if (e.key === 'Enter' && !showcaseOpen && !e.repeat) {
        const hasStageWinners =
          (phase === 'done' && snapshot.winners.length > 0)
          || (phase === 'idle' && (usedCounts[prize.id] ?? 0) >= prizeLimit(prize) && records.some((r) => r.prizeId === prize.id))
        if (hasStageWinners) {
          e.preventDefault()
          openShowcase()
          return
        }
      }
      if (e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) {
          // 得主名單分成好幾頁：空白鍵先一頁一頁看完，看到最後一頁才接著做下面的事
          if (showcaseOpen && nextShowcasePage.current()) return
          // 抽完最後一輪：第一下先收起得主名單，再按一下才前往下一環節
          if (showcaseOpen && !canDraw) {
            closeShowcase()
          } else {
            void handleDraw()
          }
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [relay, handleDraw, stepPrize, toggleFullscreen, showcaseOpen, closeShowcase, openShowcase, canDraw, phase, snapshot.winners.length, usedCounts, prize, records])

  /* ---------------- 派生展示值 ---------------- */
  const displayPrize = useMemo(() => {
    if (phase !== 'idle' && snapshot.prizeId) return prizes.find((p) => p.id === snapshot.prizeId) ?? prize
    return prize
  }, [phase, snapshot.prizeId, prizes, prize])

  const remaining = Math.max(0, prizeLimit(displayPrize) - (usedCounts[displayPrize.id] ?? 0))

  /** 目前展示獎項的歷史中獎名單（點回已抽完獎項時自動回顯，不再空白） */
  const prizeWinners = useMemo(
    () => records.filter((r) => r.prizeId === displayPrize.id).map(winnerOf),
    [records, displayPrize.id],
  )
  /** 分幾輪抽的多種獎品：這一輪會抽到（揭曉後是剛抽出）的獎品，列在側欄的獎項下方 */
  const roundGifts = useMemo(() => {
    if (standby || !isMultiGift(displayPrize)) return undefined
    const own = records.filter((r) => r.prizeId === displayPrize.id)
    const drawn = phase === 'done' ? own.filter((r) => r.round === snapshot.roundId) : null
    const count = drawn?.length || (phase === 'rolling' ? snapshot.batch : effectiveBatch)
    // 一輪就抽完全部：上面的總數已經說明了，不重複列
    if (!count || count >= prizeLimit(displayPrize)) return undefined
    const ids = new Set((drawn?.length ? drawn : nextGifts(displayPrize, records, count)).map((g) => g.giftId))
    return giftProgress(displayPrize, records).filter((gift) => ids.has(gift.id))
  }, [standby, displayPrize, records, phase, snapshot.roundId, snapshot.batch, effectiveBatch])
  /** 每種獎品分開抽時，畫面上寫這一輪抽的是哪一種 */
  const roundGift = giftOnTurn || (phase === 'done' && roundGifts?.length === 1) ? roundGifts?.[0] : undefined
  const reviewingWinners = !standby && phase === 'idle' && remaining === 0 && prizeWinners.length > 0

  const activeNames: Winner[] = phase === 'done' ? snapshot.winners : rollingNames
  const wallViewportRef = useRef<HTMLDivElement>(null)
  const [wallViewport, setWallViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const isWinnerWall = phase === 'done' || reviewingWinners
  const wallSource = reviewingWinners ? prizeWinners : activeNames
  const wallHasGift = isWinnerWall && wallSource.some((p) => p.gift)
  /** 名字牆不用捲動最多排得下幾張 */
  const wallCap = useMemo(
    () =>
      stageWallCapacity({
        count: WALL_PREVIEW_MAX,
        width: wallViewport.width,
        height: wallViewport.height,
        isWinners: isWinnerWall,
        isGrandDone: isWinnerWall && effectivePrizeTier(displayPrize) === 'grand',
        hasGift: wallHasGift,
        showId: rosterHasId,
      }),
    [wallViewport.width, wallViewport.height, isWinnerWall, displayPrize, wallHasGift, rosterHasId],
  )
  /** 名字牆上排出來的人：人太多時只排前面一部分，完整名單看全螢幕名單 */
  const wallPeople = useMemo(() => wallSource.slice(0, wallCap), [wallSource, wallCap])
  /** 這一輪（或回看的獎項）實際有幾位，可能比名字牆排出來的多 */
  const wallTotal = phase === 'rolling' ? snapshot.batch : phase === 'done' ? snapshot.winners.length : reviewingWinners ? prizeWinners.length : effectiveBatch
  const wallTrimmed = !standby && wallTotal > wallCap

  /** 名字牆上的席位數：待機回看時展示已中獎人數，否則等於本輪可抽人數 / 揭曉人數 */
  const seats =
    phase === 'idle' && !reviewingWinners
      ? standby ? 0 : Math.min(effectiveBatch, wallCap)
      : wallPeople.length

  const roundLabel = useMemo(() => {
    if (reviewingWinners) return `已揭曉 ${prizeWinners.length} 人`
    const n = phase === 'done' && snapshot.roundIndex > 0 ? snapshot.roundIndex : roundCount(records) + 1
    return `第 ${String(n).padStart(2, '0')} 輪`
  }, [reviewingWinners, prizeWinners.length, phase, snapshot.roundIndex, records])

  const stageStatus =
    phase === 'rolling'
      ? '幸運正在流轉'
      : phase === 'done'
        ? '恭喜以下幸運得主'
        : reviewingWinners
          ? '本獎項已全部揭曉'
          : '好運，即將揭曉'

  /** 揭曉後名字牆只排得下一部分時，提醒還有完整名單可看 */
  const trimmedNote = phase === 'done' && wallTrimmed ? `本輪共 ${wallTotal} 位得主，按 Enter 看全部` : ''
  const drawHint =
    phase === 'rolling'
      ? `${wallTrimmed ? `正在抽出 ${wallTotal} 位 · ` : ''}${draw.autoStopSeconds > 0
        ? `幸運流轉中 · ${autoStopLeft || 1} 秒後自動揭曉`
        : stopReady
          ? '按空格鍵或點選停止，揭曉幸運名單'
          : '幸運正在匯聚，請稍候…'}`
      : reviewingWinners
        ? `已揭曉全部 ${prizeWinners.length} 位幸運得主 · ${moveOn ? moveOnHint : '可切換其他獎項繼續抽獎'}`
        : moveOn
          ? `${trimmedNote || blockReason} · ${moveOnHint}`
          : !canDraw
            ? `${blockReason} · 可在管理端調大名額或切換獎項`
            : unassigned
              ? '這個環節還沒選擇獎項 · 請到管理端的「流程編排」設定，或直接進入下一環節'
              : standby && resuming && flowTarget
                ? `上次進行到這裡：第 ${flow.steps.indexOf(flowTarget) + 1} 步「${stepTitle(flowTarget, prizes)}」`
                : phase === 'done'
                  ? trimmedNote ? `${trimmedNote}（也可以點選名單）` : '這一刻，幸運屬於你'
                  : wallTrimmed ? `本輪一次抽出 ${wallTotal} 位，揭曉後分頁顯示` : '虛位以待，準備好迎接屬於你的高光時刻'

  const needGesture = bgm.blocked

  const wallClass = `name-wall${phase === 'rolling' ? ' rolling' : ''}${phase === 'done' || reviewingWinners ? ' winners' : ''}`
  const prizeEffect = useMemo(() => resolvePrizeEffect(displayPrize), [displayPrize])
  const prizeTier = effectivePrizeTier(displayPrize)
  const customIntroUrl = useAssetUrl(
    prizeEffect.videoEnabled && prizeEffect.introMode === 'custom' ? prizeEffect.introAssetId : null,
  )
  const customBgUrl = useAssetUrl(
    prizeEffect.videoEnabled && prizeEffect.bgMode === 'custom' ? prizeEffect.bgAssetId : null,
  )
  const introVideoSrc = !prizeEffect.videoEnabled
    ? null
    : prizeEffect.introMode === 'builtin'
      ? BUILTIN_EFFECT_VIDEOS[prizeEffect.theme].intro
      : prizeEffect.introMode === 'custom'
        ? customIntroUrl
        : null
  const bgVideoSrc = !prizeEffect.videoEnabled
    ? null
    : prizeEffect.bgMode === 'builtin'
      ? BUILTIN_EFFECT_VIDEOS[prizeEffect.theme].bg
      : prizeEffect.bgMode === 'custom'
        ? customBgUrl
        : null

  const [introPlaying, setIntroPlaying] = useState(false)
  const introVideoRef = useRef<HTMLVideoElement>(null)
  const bgVideoRef = useRef<HTMLVideoElement>(null)
  const showcaseBgVideoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (phase === 'rolling' && introVideoSrc) {
      setIntroPlaying(true)
    } else {
      setIntroPlaying(false)
    }
  }, [phase, snapshot.roundId, introVideoSrc])

  // 自動播放備援：若瀏覽器阻止有聲影片自動播放，自動降級為靜音重播避免黑畫面卡住
  useEffect(() => {
    const v = introVideoRef.current
    if (!introPlaying || !v) return
    v.currentTime = 0
    v.muted = prizeEffect.muted
    const p = v.play()
    if (p) {
      p.catch(() => {
        v.muted = true
        void v.play().catch(() => setIntroPlaying(false))
      })
    }
  }, [introPlaying, introVideoSrc, prizeEffect.muted, snapshot.roundId])

  /* ---------------- 抽中後全螢幕名單 & 特/一等獎全流程全螢幕動效（獨佔 100% 視口，無多餘按鈕） ---------------- */
  const grandRolling = phase === 'rolling' && prizeTier === 'grand'
  const firstRolling = phase === 'rolling' && prizeTier === 'first'
  const grandDone = (phase === 'done' || reviewingWinners) && prizeTier === 'grand'
  const firstDone = (phase === 'done' || reviewingWinners) && prizeTier === 'first'
  const isTierFullscreenRolling = grandRolling || firstRolling

  // 揭曉光環動效僅持續 1.5s，播完後立即解除安裝 DOM 釋放 GPU 合成層，避免常駐在背景影片上方
  const [revealBurstActive, setRevealBurstActive] = useState(false)
  useEffect(() => {
    if (phase === 'done' && (prizeTier === 'grand' || prizeTier === 'first')) {
      setRevealBurstActive(true)
      const timer = setTimeout(() => setRevealBurstActive(false), 1500)
      return () => clearTimeout(timer)
    }
    setRevealBurstActive(false)
  }, [phase, snapshot.roundId, prizeTier])
  const showRevealBurst = revealBurstActive && phase === 'done' && (prizeTier === 'grand' || prizeTier === 'first')

  const showcasePeople = useMemo<Winner[]>(() => {
    if (reviewingWinners) return prizeWinners
    if (phase === 'done') return snapshot.winners
    return rollingNames
  }, [reviewingWinners, prizeWinners, phase, snapshot.winners, rollingNames])

  const showcaseActive =
    isTierFullscreenRolling
    || (showcaseOpen && showcasePeople.length > 0 && (phase === 'done' || reviewingWinners))

  const showBgVideo = !!bgVideoSrc && (phase === 'rolling' || phase === 'done' || reviewingWinners)
  const showArenaBgVideo = showBgVideo && !showcaseActive && !introPlaying
  const showShowcaseBgVideo = showBgVideo && showcaseActive && !introPlaying
  useEffect(() => {
    const activeVideo = showShowcaseBgVideo
      ? showcaseBgVideoRef.current
      : showArenaBgVideo
        ? bgVideoRef.current
        : null
    if (!activeVideo) return
    activeVideo.muted = prizeEffect.muted
    const p = activeVideo.play()
    if (p) {
      p.catch(() => {
        activeVideo.muted = true
        void activeVideo.play().catch(() => {})
      })
    }
  }, [showArenaBgVideo, showShowcaseBgVideo, bgVideoSrc, prizeEffect.muted])

  /* ---------------- 席位牆 2D 自適應尺寸（同時適配寬/高、視窗/全螢幕、任意中獎人數） ---------------- */

  useLayoutEffect(() => {
    const el = wallViewportRef.current
    if (!el) return
    const sync = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      setWallViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync)
      return () => window.removeEventListener('resize', sync)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [!relay, ending])

  const wallLayout = useMemo(
    () =>
      computeStageWallLayout({
        count: seats,
        width: wallViewport.width,
        height: wallViewport.height,
        isWinners: isWinnerWall,
        isGrandDone: grandDone,
        hasGift: wallHasGift,
        showId: rosterHasId,
      }),
    [wallHasGift, seats, wallViewport.width, wallViewport.height, isWinnerWall, grandDone, rosterHasId],
  )

  const wallStyle = useMemo(() => wallStyleFromLayout(wallLayout), [wallLayout])

  const showcaseViewportRef = useRef<HTMLDivElement>(null)
  const showcaseBodyRef = useRef<HTMLDivElement>(null)
  const [showcaseViewport, setShowcaseViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  /** 分頁列加名單的總高度，與分頁列本身的高度（沒出現是 0） */
  const [showcaseArea, setShowcaseArea] = useState<{ height: number; pager: number }>({ height: 0, pager: 0 })

  useLayoutEffect(() => {
    if (!showcaseActive) return
    const el = showcaseViewportRef.current
    if (!el) return
    const sync = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      setShowcaseViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
      const body = showcaseBodyRef.current
      const pagerEl = body?.querySelector<HTMLElement>('.winner-showcase-pager')
      const area = { height: Math.floor(body?.clientHeight ?? h), pager: pagerEl ? Math.ceil(pagerEl.offsetHeight) : 0 }
      setShowcaseArea((prev) => (prev.height === area.height && prev.pager === area.pager ? prev : area))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync)
      return () => window.removeEventListener('resize', sync)
    }
    // 分頁列出現或消失時名單的高度會變，所以只要盯著名單與整塊區域就夠了
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    if (showcaseBodyRef.current) observer.observe(showcaseBodyRef.current)
    return () => observer.disconnect()
  }, [showcaseActive])

  // 一頁放不下時照「得主名單排序」的設定排好、分頁；每一頁各自算版面
  const showcasePages = useShowcasePages({
    active: showcaseActive,
    rolling: isTierFullscreenRolling,
    people: showcasePeople,
    viewport: showcaseViewport,
    area: showcaseArea,
    isGrandDone: grandDone,
    page: showcasePage,
  })
  const showcaseLayout = showcasePages.layout
  const totalShowcasePages = showcasePages.total
  const safeShowcasePage = showcasePages.page
  const visibleShowcasePeople = showcasePages.people
  const showcasePaged = showcaseActive && !isTierFullscreenRolling && totalShowcasePages > 1

  /** 翻頁：到第一頁或最後一頁就停住 */
  const turnShowcasePage = useCallback(
    (delta: -1 | 1) => setShowcasePage((p) => Math.max(0, Math.min(totalShowcasePages - 1, Math.min(p, totalShowcasePages - 1) + delta))),
    [totalShowcasePages],
  )
  nextShowcasePage.current = () => {
    if (!showcasePaged || safeShowcasePage >= totalShowcasePages - 1) return false
    turnShowcasePage(1)
    return true
  }

  // 控制台或手機按了「上一頁／下一頁」；連續送來的只算一次，免得投影畫面被翻得來回跳
  const lastRemoteTurn = useRef(0)
  useEffect(() => {
    if (!showcasePaged) return
    const onRemoteTurn = (e: Event) => {
      const now = Date.now()
      if (now - lastRemoteTurn.current < REMOTE_TURN_GAP_MS) return
      lastRemoteTurn.current = now
      turnShowcasePage((e as CustomEvent<-1 | 1>).detail === -1 ? -1 : 1)
    }
    window.addEventListener('lucky-night:showcase-page', onRemoteTurn)
    return () => window.removeEventListener('lucky-night:showcase-page', onRemoteTurn)
  }, [showcasePaged, turnShowcasePage])

  // 把分頁狀態告訴控制台與手機；有新的視窗連上來時再說一次
  const reportShowcase = useLive((s) => s.reportShowcase)
  const peerCount = peers.length
  useEffect(() => {
    reportShowcase(showcasePaged ? { page: safeShowcasePage, pages: totalShowcasePages, label: showcasePages.label } : null)
  }, [reportShowcase, showcasePaged, safeShowcasePage, totalShowcasePages, showcasePages.label, peerCount])

  const showcaseWallStyle = useMemo(() => wallStyleFromLayout(showcaseLayout), [showcaseLayout])
  const showcaseRevealStep = useMemo(() => {
    if (visibleShowcasePeople.length <= 1) return draw.revealDelay
    return Math.min(draw.revealDelay, Math.floor(1500 / visibleShowcasePeople.length))
  }, [draw.revealDelay, visibleShowcasePeople.length])
  const canOpenShowcase = (phase === 'done' && activeNames.length > 0) || reviewingWinners

  useEffect(() => {
    if (!showcaseActive || totalShowcasePages <= 1) return
    const onPageKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.matches('input,textarea,select') || target.isContentEditable)) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setShowcasePage((p) => (p - 1 + totalShowcasePages) % totalShowcasePages)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setShowcasePage((p) => (p + 1) % totalShowcasePages)
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        // 簡報筆的上一頁／下一頁
        e.preventDefault()
        turnShowcasePage(e.key === 'PageUp' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onPageKey)
    return () => window.removeEventListener('keydown', onPageKey)
  }, [showcaseActive, totalShowcasePages, turnShowcasePage])
  const arenaClass = [
    'arena',
    grandRolling && 'grand-rolling',
    firstRolling && 'first-rolling',
    grandDone && 'grand-done',
    firstDone && 'first-done',
    showBgVideo && 'has-effect-video',
  ].filter(Boolean).join(' ')

  const stageOnstage = peers.some((p) => p.role === 'admin')

  return (
    <div
      className={`stage-page phase-${phase}${bgUrl ? ' has-bg' : ''}${showcaseActive ? ' showcase-active' : ''}`}
      ref={pageRef}
      style={backgroundStyle(background)}
    >
      {bgUrl && (
        <div
          className="stage-bg-image"
          style={{
            backgroundImage: `url("${bgUrl}")`,
            opacity: background.imageOpacity / 100,
            filter: background.imageBlur ? `blur(${background.imageBlur}px)` : undefined,
            transform: background.imageBlur ? 'scale(1.06)' : undefined,
          }}
        />
      )}
      {background.dim > 0 && <div className="stage-bg-dim" style={{ opacity: background.dim / 100 }} />}
      {/* 自訂背景圖通常是高飽和的實景海報，直接鋪會讓中部與底部的淺色文字失去對比。
          這一層不壓暗整張圖，只把上下兩端漸深、中心輕微收暗，給文字一個可讀的台階。 */}
      {bgUrl && <div className="stage-scrim" />}

      <div className="stage-inner">
        <header className="stage-header">
          <div className="brand">
            <span className="brand-icon">✦</span>
            <span>
              LUCKY NIGHT
              <small>年會抽獎系統</small>
            </span>
          </div>

          <div className="stage-header-actions">
            <span className="link-status" title="管理端是否已連線">
              <i className={`link-dot${stageOnstage ? ' online' : ''}`} />
              {stageOnstage ? '管理端已連線' : '管理端未連線'}
            </span>
            {bgm.ready && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-pressed={bgm.playing}
                title="開啟或關閉抽獎前的待機音樂"
                onClick={bgm.toggle}
              >
                {bgm.playing ? '♫ 待機音樂：開' : '♫ 待機音樂：關'}
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={toggleFullscreen}>
              ⛶ 全螢幕
            </button>
            <Link className="btn btn-outline btn-sm" to="/admin" target="_blank" rel="noreferrer">
              管理後台 ↗
            </Link>
          </div>
        </header>

        <main className="stage-main">
          <div className="event-kicker">
            {copy.kicker} <span>{copy.year}</span>
          </div>
          <h1 className="stage-title">{copy.title}</h1>
          <p className="stage-subtitle">{copy.subtitle}</p>

          {relay ? (
            <RelayArena session={relay} />
          ) : ending && flowStep ? (
            <StageEnding title={stepTitle(flowStep, prizes)} />
          ) : (
            <>
          <section className="draw-layout">
            <aside className="prize-panel">
              <StageSchedule items={items} disabled={phase === 'rolling'} all={standby && !unassigned} roundGifts={roundGifts} />
              <div className="pool-summary">
                <span>參與抽獎</span>
                <strong>{standby ? people.length : pool.length} 人</strong>
                <small>
                  {draw.maxWinsPerPerson > 1
                    ? `每人最多中獎 ${draw.maxWinsPerPerson} 次`
                    : '未中獎人員自動進入下一輪'}
                </small>
              </div>
            </aside>

            <div className={arenaClass} aria-live={phase === 'done' ? 'polite' : 'off'}>
              <div className="arena-top">
                <span>{stageStatus}</span>
                <span className="arena-round-pill">{roundLabel}</span>
              </div>

              {showArenaBgVideo && bgVideoSrc && (
                <div className={`effect-video-bg-wrap theme-${prizeEffect.theme}`} aria-hidden="true">
                  <video
                    ref={bgVideoRef}
                    className="effect-video-bg"
                    src={bgVideoSrc}
                    autoPlay
                    loop
                    playsInline
                    muted={prizeEffect.muted}
                  />
                  <span className="effect-video-scrim" />
                </div>
              )}

              {grandRolling && !showBgVideo && !showcaseActive && (
                <div className="grand-draw-effects" aria-hidden="true">
                  <span className="grand-beam beam-left" />
                  <span className="grand-beam beam-right" />
                  <span className="grand-halo grand-halo-outer" />
                  <span className="grand-halo grand-halo-inner" />
                  <span className="grand-halo grand-halo-core" />
                  <span className="grand-sweep" />
                  <div className="tier-sparks">
                    {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
                  </div>
                </div>
              )}

              {firstRolling && !showBgVideo && !showcaseActive && (
                <div className="first-draw-effects" aria-hidden="true">
                  <span className="first-beam" />
                  <span className="first-halo first-halo-outer" />
                  <span className="first-halo first-halo-inner" />
                  <span className="first-sweep" />
                  <div className="tier-sparks">
                    {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
                  </div>
                </div>
              )}

              {introPlaying && introVideoSrc && !showcaseActive && (
                <div
                  className={`effect-video-intro-wrap theme-${prizeEffect.theme}`}
                  onClick={() => setIntroPlaying(false)}
                  title="點選可立即跳過片頭"
                >
                  <video
                    ref={introVideoRef}
                    className="effect-video-intro"
                    src={introVideoSrc}
                    autoPlay
                    playsInline
                    muted={prizeEffect.muted}
                    onEnded={() => setIntroPlaying(false)}
                    onError={() => setIntroPlaying(false)}
                  />
                  {prizeEffect.introMode === 'builtin' && (
                    <div className="effect-video-intro-label" aria-hidden="true">
                      <strong>{displayPrize.name}</strong>
                      <small>{prizeEffect.theme === 'crimson' ? '鴻運當頭 · 終極幸運降臨' : '榮耀時刻即將揭曉'}</small>
                    </div>
                  )}
                </div>
              )}

              {!introPlaying && grandRolling && !introVideoSrc && !prizeEffect.videoEnabled && !showcaseActive && (
                <div className="grand-intro" aria-hidden="true">
                  <div className="grand-comet-field">
                    {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
                  </div>
                  <div className="grand-gate"><span>✦</span></div>
                  <div className="grand-intro-label">
                    <strong>{displayPrize.name}</strong>
                    <small>鴻運當頭 · 終極幸運降臨</small>
                  </div>
                </div>
              )}

              {!introPlaying && firstRolling && !introVideoSrc && !prizeEffect.videoEnabled && !showcaseActive && (
                <div className="first-intro" aria-hidden="true">
                  <div className="first-ray-field">
                    {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
                  </div>
                  <div className="first-crest"><span>♛</span></div>
                  <div className="first-intro-label">
                    <strong>{displayPrize.name}</strong>
                    <small>榮耀時刻即將揭曉</small>
                  </div>
                </div>
              )}

              {showRevealBurst && !showcaseActive && (
                <div
                  key={`reveal-${confetti.key}-${prizeTier}`}
                  className={`reveal-effects ${grandDone ? 'reveal-grand' : 'reveal-first'}`}
                  aria-hidden="true"
                >
                  <span className="reveal-flash" />
                  <span className="reveal-ring ring-1" />
                  <span className="reveal-ring ring-2" />
                  {grandDone && <span className="reveal-ring ring-3" />}
                  {grandDone && <span className="reveal-crown-orbit" />}
                </div>
              )}

              <div className="orbital ring-one" />
              <div className="orbital ring-two" />
              <div className="orbital ring-three" />

              <div className="center-stage">
                <div className="prize-caption">
                  {standby ? '抽獎即將開始' : displayPrize.name}
                  {!standby && (
                    <small>
                      {roundGift ? `本輪抽「${roundGift.name}」 · 剩餘 ${roundGift.left} 份` : `${giftLabel(displayPrize)} · 剩餘 ${remaining} 名`}
                    </small>
                  )}
                </div>

                <div
                  className="name-wall-viewport"
                  ref={wallViewportRef}
                  onClick={canOpenShowcase ? openShowcase : undefined}
                >
                  <div
                    className={wallClass}
                    style={wallStyle}
                    data-density={densityOf(seats)}
                    data-count={seats}
                    data-adaptive={wallLayout ? 'true' : undefined}
                    data-hide-id={wallLayout?.hideId ? 'true' : undefined}
                    data-scrollable={wallLayout?.scrollable ? 'true' : undefined}
                  >
                    {showcaseActive
                      ? null
                      : phase === 'idle' && !reviewingWinners
                        ? Array.from({ length: seats }, (_, i) => (
                            <EmptySeat key={`seat-${i}`} delay={i * 70} />
                          ))
                        : wallPeople.map((person, i) => (
                            /*
                              滾動/揭曉態用下標做 key 避免節點頻繁解除安裝閃爍；
                              切回已抽完獎項回看時帶 prizeId 與 person.id，立即展示不重播入場延遲。
                            */
                            <PersonCard
                              key={reviewingWinners ? `${displayPrize.id}-${person.id}-${i}` : i}
                              person={person}
                              delay={phase === 'done' ? i * draw.revealDelay : 0}
                              animate={phase === 'done'}
                            />
                          ))}
                  </div>
                </div>

                <p className="draw-hint">{drawHint}</p>
              </div>

              <div className="arena-bottom">
                <span>{copy.arenaBottom}</span>
              </div>
            </div>
          </section>

          <div className="draw-controls">
            {!standby && <div className="batch">
              本輪抽取
              <button
                type="button"
                onClick={() => stepBatch(-1)}
                disabled={phase === 'rolling' || batch <= 1}
                aria-label="減少本輪人數"
              >
                −
              </button>
              <strong>{batch}</strong>
              <button
                type="button"
                onClick={() => stepBatch(1)}
                disabled={phase === 'rolling' || batch >= Math.min(draw.batchMax, giftOnTurn?.left ?? Infinity)}
                aria-label="增加本輪人數"
              >
                ＋
              </button>
              人
              {draw.batchMax < prizeLimit(prize) ? (
                <button
                  type="button"
                  className="cap cap-action"
                  disabled={phase === 'rolling'}
                  onClick={() => {
                    updateDraw({ batchMax: prizeLimit(prize) })
                    syncBatchToPrize()
                  }}
                  title={`將每輪人數上限調至${prizeLimit(prize)}人`}
                >
                  上限 {draw.batchMax} 人 · 調至 {prizeLimit(prize)} 人
                </button>
              ) : (
                <span className="cap">上限 {draw.batchMax} 人</span>
              )}
            </div>}

            <button
              type="button"
              className={`draw-button${phase === 'rolling' ? ' is-rolling' : ''}`}
              onClick={handleDraw}
              disabled={(phase === 'rolling' && !stopReady) || (phase !== 'rolling' && !canDraw && !moveOn)}
            >
              {phase === 'rolling'
                ? stopReady
                  ? draw.autoStopSeconds > 0
                    ? `停止 · ${autoStopLeft || 1} 秒後自動揭曉`
                    : '停止 · 揭曉幸運'
                  : '幸運匯聚中…'
                : moveOn
                  ? flowLabel
                : !canDraw
                  ? blockReason
                  : standby
                    ? flowTarget ? flowLabel : '流程已結束'
                  : phase === 'done'
                    ? '✦ 繼續抽獎'
                    : '✦ 開始抽獎'}
            </button>

            <div className="shortcut">
              <kbd>↑</kbd><kbd>↓</kbd> 切換獎項 <span>·</span> <kbd>Space</kbd> 開始 / 停止 <span>·</span> <kbd>F</kbd> 全螢幕
            </div>
          </div>
            </>
          )}

          <footer className="stage-footer">
            <span>
              {people.length} 位參與者 · {records.length} 位幸運得主
            </span>
            <span>{copy.footerNote}</span>
            <span>{copy.footerBrand}</span>
          </footer>
        </main>
      </div>

      {showcaseActive && !relay && (
        <div
          className={[
            'winner-showcase',
            (grandDone || grandRolling) && 'is-grand',
            (firstDone || firstRolling) && 'is-first',
            isTierFullscreenRolling && 'is-rolling',
            showShowcaseBgVideo && 'has-effect-video',
          ].filter(Boolean).join(' ')}
          role="dialog"
          aria-modal="true"
          aria-label={`${displayPrize.name}${isTierFullscreenRolling ? '抽獎中' : '中獎名單'}`}
          onClick={(e) => {
            if (!isTierFullscreenRolling && e.target === e.currentTarget) closeShowcase()
          }}
        >
          {showShowcaseBgVideo && bgVideoSrc && (
            <div className={`effect-video-bg-wrap theme-${prizeEffect.theme}`} aria-hidden="true">
              <video
                ref={showcaseBgVideoRef}
                className="effect-video-bg"
                src={bgVideoSrc}
                autoPlay
                loop
                playsInline
                preload="auto"
                muted={prizeEffect.muted}
              />
              <span className="effect-video-scrim" />
            </div>
          )}

          {grandRolling && !showBgVideo && !introPlaying && (
            <div className="grand-draw-effects" aria-hidden="true">
              <span className="grand-beam beam-left" />
              <span className="grand-beam beam-right" />
              <span className="grand-halo grand-halo-outer" />
              <span className="grand-halo grand-halo-inner" />
              <span className="grand-halo grand-halo-core" />
              <span className="grand-sweep" />
              <div className="tier-sparks">
                {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
              </div>
            </div>
          )}

          {firstRolling && !showBgVideo && !introPlaying && (
            <div className="first-draw-effects" aria-hidden="true">
              <span className="first-beam" />
              <span className="first-halo first-halo-outer" />
              <span className="first-halo first-halo-inner" />
              <span className="first-sweep" />
              <div className="tier-sparks">
                {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
              </div>
            </div>
          )}

          {introPlaying && introVideoSrc && (
            <div
              className={`effect-video-intro-wrap theme-${prizeEffect.theme}`}
              onClick={() => setIntroPlaying(false)}
              title="點選可立即跳過片頭"
            >
              <video
                ref={introVideoRef}
                className="effect-video-intro"
                src={introVideoSrc}
                autoPlay
                playsInline
                muted={prizeEffect.muted}
                onEnded={() => setIntroPlaying(false)}
                onError={() => setIntroPlaying(false)}
              />
              {prizeEffect.introMode === 'builtin' && (
                <div className="effect-video-intro-label" aria-hidden="true">
                  <strong>{displayPrize.name}</strong>
                  <small>{prizeEffect.theme === 'crimson' ? '鴻運當頭 · 終極幸運降臨' : '榮耀時刻即將揭曉'}</small>
                </div>
              )}
            </div>
          )}

          {!introPlaying && grandRolling && !introVideoSrc && !prizeEffect.videoEnabled && (
            <div className="grand-intro" aria-hidden="true">
              <div className="grand-comet-field">
                {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
              </div>
              <div className="grand-gate"><span>✦</span></div>
              <div className="grand-intro-label">
                <strong>{displayPrize.name}</strong>
                <small>鴻運當頭 · 終極幸運降臨</small>
              </div>
            </div>
          )}

          {!introPlaying && firstRolling && !introVideoSrc && !prizeEffect.videoEnabled && (
            <div className="first-intro" aria-hidden="true">
              <div className="first-ray-field">
                {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
              </div>
              <div className="first-crest"><span>♛</span></div>
              <div className="first-intro-label">
                <strong>{displayPrize.name}</strong>
                <small>榮耀時刻即將揭曉</small>
              </div>
            </div>
          )}

          {showRevealBurst && (
            <div
              key={`showcase-reveal-${confetti.key}-${prizeTier}`}
              className={`reveal-effects ${grandDone ? 'reveal-grand' : 'reveal-first'}${showShowcaseBgVideo ? ' reveal-lite' : ''}`}
              aria-hidden="true"
            >
              <span className="reveal-flash" />
              <span className="reveal-ring ring-1" />
              {!showShowcaseBgVideo && <span className="reveal-ring ring-2" />}
              {grandDone && !showShowcaseBgVideo && <span className="reveal-ring ring-3" />}
              {grandDone && !showShowcaseBgVideo && <span className="reveal-crown-orbit" />}
            </div>
          )}

          <header className="winner-showcase-head">
            <h2>
              {displayPrize.name}
              {displayPrize.gift && <small>{roundGift?.name ?? giftLabel(displayPrize)}</small>}
              <span className="winner-showcase-sub">
                {isTierFullscreenRolling
                  ? draw.autoStopSeconds > 0
                    ? `幸運流轉中 · ${autoStopLeft || 1} 秒後揭曉`
                    : '幸運正在流轉'
                  : `共 ${showcasePeople.length} 人`}
              </span>
            </h2>
          </header>

          <div className="winner-showcase-body" ref={showcaseBodyRef}>
          {showcasePaged && (
            <ShowcasePager page={safeShowcasePage} total={totalShowcasePages} label={showcasePages.label} onTurn={turnShowcasePage} />
          )}

          <div
            className="winner-showcase-viewport"
            ref={showcaseViewportRef}
            onClick={(e) => {
              if (!isTierFullscreenRolling && e.target === e.currentTarget) closeShowcase()
            }}
          >
            <div
              className={`name-wall winner-showcase-wall ${isTierFullscreenRolling ? 'rolling' : 'winners'}`}
              style={showcaseWallStyle}
              data-density={densityOf(visibleShowcasePeople.length)}
              data-count={visibleShowcasePeople.length}
              data-adaptive={showcaseLayout ? 'true' : undefined}
              data-hide-id={showcaseLayout?.hideId ? 'true' : undefined}
              data-scrollable={showcaseLayout?.scrollable ? 'true' : undefined}
            >
              {visibleShowcasePeople.map((person, i) => (
                <PersonCard
                  key={
                    isTierFullscreenRolling || (phase === 'done' && safeShowcasePage === 0)
                      ? i
                      : `sc-${displayPrize.id}-${snapshot.roundId}-p${safeShowcasePage}-${person.id}-${i}`
                  }
                  person={person}
                  delay={!isTierFullscreenRolling && phase === 'done' && safeShowcasePage === 0 ? i * showcaseRevealStep : 0}
                  animate={!isTierFullscreenRolling && phase === 'done' && safeShowcasePage === 0}
                />
              ))}
            </div>
          </div>
          </div>
        </div>
      )}

      <Confetti fireKey={confetti.key} enabled={draw.confetti} tier={confetti.tier} videoActive={showBgVideo} />

      {needGesture && (
        <div className="audio-gate">
          <h2>點選任意處開啟聲音</h2>
          <p>瀏覽器阻止了自動播放，點一下即可播放背景音樂與抽獎音效</p>
          <button type="button" className="btn btn-primary" onClick={bgm.play}>
            ▶ 開啟聲音
          </button>
        </div>
      )}
    </div>
  )
}
