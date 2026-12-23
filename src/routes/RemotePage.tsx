import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { relayAllowsDraw, useRelaySession, useRelaySync } from '../store/relay'
import { flushPersistenceNow, hydrate, reloadFromSource, useStorage } from '../lib/persist'
import { authenticateRemote, extractUrlToken, fetchHealth, setDisplayTarget, setStoredRemoteToken } from '../lib/api'
import { useCurrentPrize, useEffectiveBatch, usePool, useUsedCounts } from '../hooks/useLottery'
import { useFlowController } from '../hooks/useFlowController'
import { eligiblePeople } from '../lib/zones'
import { winnerOf } from '../lib/gifts'
import { analyzeDeptDrawStrategy, isBoostEligiblePrize, isUniqueDeptPrize } from '../lib/draw'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { toast, toastError } from '../components/Toast'
import { RemoteAuthGate, type RemoteAuthState } from '../remote/RemoteAuthGate'
import { RemoteFlowTab } from '../remote/RemoteFlowTab'
import { RemoteLotteryTab } from '../remote/RemoteLotteryTab'
import { isHandover, RemoteRelayTab } from '../remote/RemoteRelayTab'

type RemoteTab = 'flow' | 'lottery' | 'relay'

export default function RemotePage() {
  const [authState, setAuthState] = useState<RemoteAuthState>('checking')
  const [authError, setAuthError] = useState('')
  const [tokenInput, setTokenInput] = useState(() => extractUrlToken())
  const [submitting, setSubmitting] = useState(false)
  const [deviceId, setDeviceId] = useState('')

  const checkAccess = useCallback(async (silent = false) => {
    if (!silent) setAuthState('checking')
    setAuthError('')
    const health = await fetchHealth()
    if (silent && (!health || health.locked)) return
    if (!health || health.storage !== 'json') {
      setAuthState('offline')
      return
    }
    if (health.authorized) {
      await reloadFromSource()
      setDeviceId(health.deviceId ?? '')
      setAuthState('authorized')
      return
    }
    if (health.locked) {
      setAuthState('locked')
      return
    }
    if (health.remoteEnabled === false) {
      setAuthState('disabled')
      return
    }
    setAuthState('need-token')
  }, [])

  useEffect(() => {
    void checkAccess()
  }, [checkAccess])

  // 被鎖定擋下時定期詢問，電腦解除鎖定後自動恢復
  useEffect(() => {
    if (authState !== 'locked') return
    const timer = setInterval(() => void checkAccess(true), 3000)
    return () => clearInterval(timer)
  }, [authState, checkAccess])

  useEffect(() => {
    const onRevoked = (event: Event) => {
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason
      if (reason === 'locked') {
        setAuthState('locked')
        return
      }
      setStoredRemoteToken('')
      if (reason === 'disabled') {
        setAuthError('電腦端已暫停手機遙控，請在電腦管理後台重新開啟')
        setAuthState('disabled')
      } else {
        setAuthError('電腦端已更新配對碼，請重新掃碼或輸入新配對碼')
        setAuthState('need-token')
      }
    }
    window.addEventListener('lucky-night:remote-revoked', onRevoked)
    return () => window.removeEventListener('lucky-night:remote-revoked', onRevoked)
  }, [])

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = tokenInput.trim()
    if (!clean) {
      setAuthError('請輸入電腦管理後台顯示的 8 位配對碼')
      return
    }
    setSubmitting(true)
    setAuthError('')
    const res = await authenticateRemote(clean)
    if (!res.ok) {
      setAuthError(res.error || '配對失敗')
      if (res.status === 403) setAuthState('disabled')
      if (res.status === 423) setAuthState('locked')
      setSubmitting(false)
      return
    }
    await hydrate()
    setDeviceId((await fetchHealth())?.deviceId ?? '')
    setSubmitting(false)
    setAuthState('authorized')
    toast('已連線大螢幕')
  }

  if (authState === 'authorized') {
    return <RemoteController deviceId={deviceId} />
  }

  return (
    <RemoteAuthGate
      authState={authState}
      authError={authError}
      tokenInput={tokenInput}
      submitting={submitting}
      onTokenChange={setTokenInput}
      onPair={(e) => void handlePair(e)}
      onRetry={() => void checkAccess()}
    />
  )
}

function RemoteController({ deviceId }: { deviceId: string }) {
  const init = useLive((s) => s.init)
  useEffect(() => init('remote'), [init])
  useRelaySync()
  const relayId = useRelaySession()?.id

  const prizes = useStore((s) => s.prizes)
  const batch = useStore((s) => s.batch)
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const draw = useStore((s) => s.draw)
  const selectedPrizeId = useStore((s) => s.selectedPrizeId)
  const setSelectedPrize = useStore((s) => s.setSelectedPrize)
  const stepBatch = useStore((s) => s.stepBatch)
  const storageMode = useStorage((s) => s.mode)

  const prize = useCurrentPrize()
  const pool = usePool(prize)
  const effective = useEffectiveBatch()
  const usedCounts = useUsedCounts()
  const isBoostPrize = useMemo(() => isBoostEligiblePrize(prizes, prize.id), [prizes, prize.id])
  const uniqueDept = useMemo(() => isUniqueDeptPrize(prizes, prize.id), [prizes, prize.id])
  const deptStrategy = useMemo(
    () =>
      analyzeDeptDrawStrategy({
        pool,
        allPeople: eligiblePeople(people, prize),
        records,
        effective,
        enabled: draw.deptCoverage,
        isBoostPrize,
        uniqueDept,
      }),
    [pool, people, prize, records, effective, draw.deptCoverage, isBoostPrize, uniqueDept],
  )

  const phase = useLive((s) => s.snapshot.phase)
  const winners = useLive((s) => s.snapshot.winners)
  const prizeWinners = useMemo(
    () => records.filter((r) => r.prizeId === prize.id).map(winnerOf),
    [records, prize.id],
  )
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const sendCmd = useLive((s) => s.sendCmd)

  const {
    flow,
    active,
    activeIndex,
    reusableDecks,
    cueBusy,
    nativeRunning,
    nativeClick,
    activate,
    changeStep,
    turnSlide,
    playDeckPage,
  } = useFlowController()

  const [tab, setTab] = useState<RemoteTab>(() => (isHandover() ? 'relay' : flow.steps.length > 0 || reusableDecks.length > 0 ? 'flow' : 'lottery'))
  // 電腦開始一場接力抽獎時，手機自動切到對應的分頁
  useEffect(() => {
    if (relayId) setTab('relay')
    // 這場收起來後回到流程分頁；交給上台的人使用時維持原畫面
    else if (!isHandover()) setTab((current) => (current === 'relay' ? 'flow' : current))
  }, [relayId])
  const [stopReady, setStopReady] = useState(false)
  const [askReset, setAskReset] = useState(false)
  const preparingDraw = useRef(false)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const rolling = phase === 'rolling'
  const remaining = Math.max(0, prizeLimit(prize) - (usedCounts[prize.id] ?? 0))

  useEffect(() => {
    if (!rolling) {
      setStopReady(false)
      return
    }
    const timer = setTimeout(() => setStopReady(true), 900)
    return () => clearTimeout(timer)
  }, [rolling])

  // 手機切回前台時主動重新整理一次狀態，避免螢幕關閉期間錯過的變更。
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void reloadFromSource()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const handleDraw = async () => {
    if (rolling) {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (effective <= 0) {
      toastError('目前獎項已抽完，或沒有可參與人員')
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      if (!(await relayAllowsDraw())) return
      // 先存好並取得最新名單與記錄，避免手機剛喚醒時用過期資料抽到已中獎的人
      await reloadFromSource()
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
      if (!stageOnline) toast('未檢測到已開啟的大螢幕視窗，開啟後會同步顯示')
    } catch (error) {
      toastError(error instanceof Error ? error.message : '無法切換到抽獎大螢幕')
    } finally {
      preparingDraw.current = false
    }
  }

  const handleSelectPrize = (id: string) => {
    if (rolling) return
    if (phase === 'done') resetLive()
    setSelectedPrize(id)
    void flushPersistenceNow()
  }

  const handleStepBatch = (delta: -1 | 1) => {
    if (rolling) return
    stepBatch(delta)
    void flushPersistenceNow()
  }

  const statusText = rolling
    ? '抽獎中'
    : relayId
      ? '接力抽獎'
    : active?.kind === 'slides'
      ? 'PPT 放映'
      : active?.kind === 'interlude'
        ? '過場畫面'
        : phase === 'done'
          ? '已揭曉'
          : stageOnline
            ? '大螢幕線上'
            : '大螢幕未連線'

  return (
    <div className="remote-page">
      <header className="remote-header">
        <div className="remote-brand">
          <span className="remote-brand-icon" aria-hidden="true">✦</span>
          <div>
            <strong>手機遙控器{deviceId && <span className="remote-device-id"> · {deviceId}</span>}</strong>
            <small>可抽 {pool.length} 人 · {prize.name}</small>
          </div>
        </div>
        <div className="remote-status-row">
          <span className={`remote-pill${rolling ? ' rolling' : stageOnline ? ' online' : ''}`}>
            <i className="remote-dot" />
            {statusText}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="重新整理狀態"
            onClick={() => {
              void reloadFromSource()
              toast('已重新整理同步')
            }}
          >
            ↻
          </button>
        </div>
      </header>

      <nav className="remote-tabs" role="tablist" aria-label="遙控模式">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'flow'}
          className={`remote-tab${tab === 'flow' ? ' active' : ''}`}
          onClick={() => setTab('flow')}
        >
          ▦ 流程 / PPT
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'lottery'}
          className={`remote-tab${tab === 'lottery' ? ' active' : ''}`}
          onClick={() => setTab('lottery')}
        >
          ▶ 抽獎 / 切獎
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'relay'}
          className={`remote-tab${tab === 'relay' ? ' active' : ''}`}
          onClick={() => setTab('relay')}
        >
          ⇄ 接力
        </button>
      </nav>

      <main className="remote-body">
        {tab === 'relay' ? (
          <RemoteRelayTab
            onChangeStep={changeStep}
            hasPrev={active?.kind === 'relay' && activeIndex > 0}
            hasNext={active?.kind === 'relay' && activeIndex < flow.steps.length - 1}
            busy={cueBusy}
          />
        ) : tab === 'flow' ? (
          <RemoteFlowTab
            flow={flow}
            active={active}
            activeIndex={activeIndex}
            reusableDecks={reusableDecks}
            prizes={prizes}
            prize={prize}
            remaining={remaining}
            effective={effective}
            phase={phase}
            rolling={rolling}
            stopReady={stopReady}
            winners={winners}
            cueBusy={cueBusy}
            nativeRunning={nativeRunning}
            nativeClick={nativeClick}
            onActivate={activate}
            onChangeStep={changeStep}
            onTurnSlide={turnSlide}
            onPlayDeckPage={playDeckPage}
            onDraw={handleDraw}
            onOpenLotteryTab={() => setTab('lottery')}
          />
        ) : (
          <RemoteLotteryTab
            prizes={prizes}
            prize={prize}
            selectedPrizeId={selectedPrizeId}
            usedCounts={usedCounts}
            remaining={remaining}
            poolCount={pool.length}
            batch={batch}
            effective={effective}
            draw={draw}
            deptStrategy={deptStrategy}
            phase={phase}
            rolling={rolling}
            stopReady={stopReady}
            winners={winners}
            prizeWinners={prizeWinners}
            stageOnline={stageOnline}
            active={active}
            cueBusy={cueBusy}
            onDraw={handleDraw}
            onStepBatch={handleStepBatch}
            onSelectPrize={handleSelectPrize}
            onSendCmd={sendCmd}
            onAskReset={() => setAskReset(true)}
            onReturnToStage={() => activate(null)}
          />
        )}
      </main>

      <ConfirmDialog
        open={askReset}
        title="讓大螢幕回到待機？"
        message="僅重設大螢幕畫面到待機狀態，不會刪除任何中獎記錄。"
        confirmText="回到待機"
        onConfirm={() => {
          resetLive()
          setAskReset(false)
          toast('大螢幕已回到待機狀態')
        }}
        onCancel={() => setAskReset(false)}
      />
    </div>
  )
}
