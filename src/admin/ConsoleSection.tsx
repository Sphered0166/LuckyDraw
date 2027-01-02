import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, deptCoverageOn, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { RelayButton } from '../components/RelayButton'
import { useRelaySession } from '../store/relay'
import { prepareDraw } from '../lib/flowCue'
import { reloadFromSource, useStorage } from '../lib/persist'
import { setDisplayTarget } from '../lib/api'
import { useDrawItems, usePool, useEffectiveBatch, useUsedCounts, useCurrentPrize, useCurrentRecords, useRoundWinners } from '../hooks/useLottery'
import { useOffDraw } from '../hooks/useFlowAdvance'
import { analyzeDeptDrawStrategy, isBoostEligiblePrize, isUniqueDeptPrize } from '../lib/draw'
import { eligiblePeople, zoneLabel } from '../lib/zones'
import { giftLabel, winnerOf, winnerText } from '../lib/gifts'
import { SFX_LABELS, playSfx } from '../lib/audio'
import { toast } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ShowcasePageControl } from '../components/ShowcasePageControl'
import { Field, Section } from './ui'
import type { SfxKey } from '../store/types'

const SFX_ORDER: SfxKey[] = ['chime', 'bell', 'fanfare', 'drumroll']

export function ConsoleSection() {
  const prizes = useStore((s) => s.prizes)
  const people = useStore((s) => s.people)
  const batch = useStore((s) => s.batch)
  const stepBatch = useStore((s) => s.stepBatch)
  const updateDraw = useStore((s) => s.updateDraw)
  const syncBatchToPrize = useStore((s) => s.syncBatchToPrize)
  const draw = useStore((s) => s.draw)
  const records = useStore((s) => s.records)
  const items = useDrawItems()
  const relay = useRelaySession()

  const prize = useCurrentPrize()
  const pool = usePool(prize)
  const effective = useEffectiveBatch()
  const usedCounts = useUsedCounts()
  /** 目前這一輪的部門保底 / 一至四等獎提權 / 二至四等獎不重複部門策略（特等獎純隨機） */
  const deptCoverage = useStore(deptCoverageOn)
  const showDept = useStore((s) => s.roster.hasDept)
  const isBoostPrize = useMemo(() => isBoostEligiblePrize(prizes, prize.id), [prizes, prize.id])
  const uniqueDept = useMemo(() => isUniqueDeptPrize(prizes, prize.id), [prizes, prize.id])
  const deptStrategy = useMemo(
    () =>
      analyzeDeptDrawStrategy({
        pool,
        allPeople: eligiblePeople(people, prize),
        records,
        effective,
        enabled: deptCoverage,
        isBoostPrize,
        uniqueDept,
      }),
    [pool, people, prize, records, effective, deptCoverage, isBoostPrize, uniqueDept],
  )

  const phase = useLive((s) => s.snapshot.phase)
  const winners = useRoundWinners()
  const namedRecords = useCurrentRecords()
  /** 停在簡報、過場等沒有東西可抽的環節 */
  const offDraw = useOffDraw()
  /** 目前選中獎項的歷史已中獎人員（切回已抽過的獎項時可直接檢視） */
  const prizeWinners = useMemo(
    () => namedRecords.filter((r) => r.prizeId === prize.id).map(winnerOf),
    [namedRecords, prize.id],
  )
  const previewWinners = phase === 'done' && winners.length > 0 ? winners : phase === 'idle' ? prizeWinners : []
  const previewLabel = phase === 'done' && winners.length > 0 ? '本輪中獎名單' : '本獎項已中獎名單'
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const sendCmd = useLive((s) => s.sendCmd)

  const [askReset, setAskReset] = useState(false)
  const [stopReady, setStopReady] = useState(false)
  const preparingDraw = useRef(false)
  const storageMode = useStorage((s) => s.mode)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const rolling = phase === 'rolling'

  useEffect(() => {
    if (!rolling) {
      setStopReady(false)
      return
    }
    const timer = setTimeout(() => setStopReady(true), 900)
    return () => clearTimeout(timer)
  }, [rolling])

  const handleDraw = async () => {
    if (rolling) {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (effective <= 0) {
      toast('目前獎項已抽完，或沒有可參與人員')
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      if (!(await prepareDraw())) return
      // 先存好並取得最新名單與記錄，避免用過期資料抽到已中獎的人
      await reloadFromSource()
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
      if (!stageOnline) toast('大螢幕未連線，本輪結果會在開啟大螢幕後同步顯示')
    } catch (error) {
      toast(error instanceof Error ? error.message : '無法切換到抽獎大螢幕')
    } finally { preparingDraw.current = false }
  }

  // 該獎項本輪最多能抽幾個
  const capReason =
    effective === 0
      ? (usedCounts[prize.id] ?? 0) >= prizeLimit(prize)
        ? '該獎項已抽滿'
        : '沒有可參與抽獎的人員'
      : effective < batch
        ? `受抽出量 / 抽獎池限制，本輪實際抽 ${effective} 人`
        : ''

  return (
    <>
      {relay ? (
      <div className="console-stage">
        <div className="live-badge">
          <i className="pulse" />接力抽獎
          <span style={{ color: 'var(--muted-dim)', letterSpacing: 0 }}>· 大螢幕{stageOnline ? '已連線' : '未連線'}</span>
        </div>
        <h2 style={{ fontSize: 22, marginBottom: 6 }}>{relay.title}</h2>
        <div className="console-actions">
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>已抽 {relay.done} 人 · 剩 {relay.giftsLeft} 份獎品</span>
          <Link className="btn btn-ghost btn-sm" to="/admin/relay" style={{ marginLeft: 'auto' }}>跳過 / 放回</Link>
          {relay.step !== 'finished' && <RelayButton className="btn btn-primary" rollingClass="btn-danger" />}
        </div>
      </div>
      ) : offDraw ? (
      <div className="console-stage">
        <div className="live-badge">
          <i className="pulse" />待機中
          <span style={{ color: 'var(--muted-dim)', letterSpacing: 0 }}>· 大螢幕{stageOnline ? '已連線' : '未連線'}</span>
        </div>
        <h2 style={{ fontSize: 22, marginBottom: 6 }}>{offDraw.title}</h2>
        <div className="console-actions">
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{offDraw.hint}</span>
          <button type="button" className="btn btn-primary" style={{ marginLeft: 'auto' }} disabled={!offDraw.next} onClick={() => offDraw.next?.()}>{offDraw.label}</button>
        </div>
      </div>
      ) : (
      <div className={`console-stage${rolling ? ' is-rolling' : ''}`}>
        <div className="live-badge">
          <i className="pulse" />
          {rolling ? '抽獎進行中' : phase === 'done' ? '本輪已揭曉' : '待機中'}
          <span style={{ color: 'var(--muted-dim)', letterSpacing: 0 }}>
            · 大螢幕{stageOnline ? '已連線' : '未連線'}
          </span>
        </div>

        <h2 style={{ fontSize: 22, marginBottom: 6 }}>
          {prize.name}
          <span style={{ fontSize: 13, color: 'var(--muted)', marginLeft: 10, letterSpacing: 0 }}>
            {giftLabel(prize)} · 剩餘 {Math.max(0, prizeLimit(prize) - (usedCounts[prize.id] ?? 0))} 名
            {prize.zones && ` · 限 ${prize.zones.map(zoneLabel).join('、')} 參加`}
          </span>
        </h2>

        <div className="console-actions">
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>本輪抽取</span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => stepBatch(-1)}
            disabled={rolling || batch <= 1}
          >
            −
          </button>
          <strong style={{ fontSize: 18, minWidth: 26, textAlign: 'center' }}>{batch}</strong>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => stepBatch(1)}
            disabled={rolling || batch >= draw.batchMax}
          >
            ＋
          </button>
          <span style={{ fontSize: 12, color: 'var(--muted-dim)' }}>上限 {draw.batchMax} 人</span>
          {draw.batchMax < prizeLimit(prize) && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={rolling}
              onClick={() => {
                updateDraw({ batchMax: prizeLimit(prize) })
                syncBatchToPrize()
              }}
            >
              調至 {prizeLimit(prize)} 人
            </button>
          )}

          <button
            type="button"
            className={rolling ? 'btn btn-danger' : 'btn btn-primary'}
            style={{ marginLeft: 'auto' }}
            onClick={handleDraw}
            disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
          >
            {rolling ? (stopReady ? '■ 停止 · 揭曉' : '幸運匯聚中…') : '▶ 開始抽獎'}
          </button>
        </div>

        {capReason && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 12 }}>{capReason}</p>
        )}

        {deptStrategy.mode !== 'off' && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: capReason ? 6 : 12 }}>
            {deptStrategy.mode === 'coverage'
              ? deptStrategy.smallDeptNames.length > 0
                ? `部門保底已生效：本輪 ${effective} 名額 ≥ ${deptStrategy.groupCount} 個分組（含 ${deptStrategy.smallDeptNames.length} 個不滿 ${deptStrategy.smallDeptThreshold} 人小部門合併為 1 組），每組至少 1 人中獎`
                : `部門保底已生效：本輪 ${effective} 個名額 ≥ ${deptStrategy.groupCount} 個部門，每個部門至少 1 人中獎`
              : deptStrategy.mode === 'top4-boost'
                ? `一至四等獎自適應傾斜已生效：${deptStrategy.boostedGroups.map((g) => `${g.label}(${g.multiplier.toFixed(1)}×)`).join('、')}${deptStrategy.uniqueDept ? '（本獎不重複部門）' : ''}`
                : `本輪 ${effective} 個名額 < ${deptStrategy.groupCount} 個保底分組，將全隨機抽取${deptStrategy.uniqueDept ? '（本獎不重複部門）' : ''}`}
          </p>
        )}

        <ShowcasePageControl variant="admin" />

        {previewWinners.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--muted-dim)', marginBottom: 6 }}>
              {previewLabel}（{previewWinners.length} 人）
            </div>
            <div className="winner-preview" style={{ marginTop: 0 }}>
              {previewWinners.map((w, i) => (
                <span className="chip" key={`${w.id}-${i}`}>
                  {winnerText(w, showDept)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
      )}

      <Section title="獎項切換" sub="順序與抽法依流程編排，點選後大螢幕會切到該環節">
        <div className="row">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`btn ${item.active ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => void item.select()}
              disabled={rolling}
            >
              {item.title}
              <span style={{ opacity: 0.65, fontSize: 12, fontWeight: 400 }}>
                {item.used}/{item.limit}{item.step?.kind === 'relay' && ' · 接力'}{!item.step && ' · 未排入流程'}
              </span>
            </button>
          ))}
        </div>
        {!relay && !offDraw && <p className="hint" style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 12 }}>
          「{prize.name}」目前有 <b style={{ color: 'var(--gold)' }}>{pool.length}</b> 人可參與；已產生{' '}
          {records.length} 條中獎記錄。
        </p>}
      </Section>

      <Section
        title="遠端控制大螢幕"
        sub="REMOTE"
        actions={
          <>
            <Link className="btn btn-ghost btn-sm" to="/admin/remote">◉ 手機掃碼遙控</Link>
            <Link className="btn btn-ghost btn-sm" to="/stage" target="_blank" rel="noreferrer">開啟大螢幕 ↗</Link>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => sendCmd({ kind: 'fullscreen' })}
            disabled={!stageOnline}
          >
            ⛶ 大螢幕全螢幕
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => sendCmd({ kind: 'bgm', action: 'toggle' })}
            disabled={!stageOnline}
          >
            ♫ 背景音樂 播放 / 暫停
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setAskReset(true)}>
            ↺ 大螢幕回到待機
          </button>
        </div>

        <Field label="在大螢幕上試聽音效" hint="音效會同時在本機播放，用於確認效果">
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className="sfx-chip"
                onClick={() => {
                  playSfx(key, useStore.getState().audio.sfxVolume)
                  sendCmd({ kind: 'sfx', sfx: key })
                }}
                disabled={!stageOnline}
              >
                ▶ {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </Field>

        {!stageOnline && (
          <p style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            尚未檢測到已開啟的大螢幕頁面。新開一個視窗存取 <span className="code-line">#/stage</span>{' '}
            後，這裡的遠端按鈕會自動可用。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={askReset}
        title="讓大螢幕回到待機？"
        message="這只影響大螢幕目前的顯示狀態（回到「好運，即將揭曉」），不會刪除任何中獎記錄或名單資料。"
        confirmText="回到待機"
        onConfirm={() => {
          resetLive()
          setAskReset(false)
          toast('大螢幕已回到待機狀態')
        }}
        onCancel={() => setAskReset(false)}
      />
    </>
  )
}
