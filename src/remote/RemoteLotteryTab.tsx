import { prizeLimit, useStore } from '../store/useStore'
import type { DeptDrawStrategyInfo } from '../lib/draw'
import { giftLabel, winnerText } from '../lib/gifts'
import type { CmdKind } from '../store/live'
import { RelayButton } from '../components/RelayButton'
import { ShowcasePageControl } from '../components/ShowcasePageControl'
import { relayEndText, useRelaySession } from '../store/relay'
import type { OffDraw } from '../hooks/useFlowAdvance'
import type { DrawItem } from '../hooks/useLottery'
import { drawItemStatus } from '../lib/flow'
import type { DrawSettings, FlowStep, Phase, Prize, Winner } from '../store/types'

/** 手機上的得主名單最多列幾個人：一次抽上千位時不把整份塞進手機畫面 */
const REMOTE_WINNER_CHIPS = 120

export function RemoteLotteryTab({
  items,
  prize,
  offDraw,
  remaining,
  poolCount,
  batch,
  effective,
  draw,
  deptStrategy,
  phase,
  rolling,
  stopReady,
  winners,
  prizeWinners,
  stageOnline,
  active,
  cueBusy,
  onDraw,
  onStepBatch,
  onSendCmd,
  onAskReset,
  onReturnToStage,
}: {
  items: DrawItem[]
  prize: Prize
  /** 停在簡報、過場等沒有東西可抽的環節；null 代表可以抽 */
  offDraw: OffDraw | null
  remaining: number
  poolCount: number
  batch: number
  effective: number
  draw: DrawSettings
  deptStrategy: DeptDrawStrategyInfo
  phase: Phase
  rolling: boolean
  stopReady: boolean
  winners: Winner[]
  prizeWinners: Winner[]
  stageOnline: boolean
  active: FlowStep | null
  cueBusy: boolean
  onDraw: () => Promise<void>
  onStepBatch: (delta: -1 | 1) => void
  onSendCmd: (cmd: CmdKind) => void
  onAskReset: () => void
  onReturnToStage: () => Promise<void>
}) {
  const showDept = useStore((s) => s.roster.hasDept)
  const relay = useRelaySession()
  const listed = phase === 'done' && winners.length > 0 ? winners : prizeWinners
  return (
    <>
      {relay ? (
      <section className="remote-card highlight">
        <div className="remote-card-head">
          <h2>接力抽獎</h2>
          <small>已抽 {relay.done} 人 · 剩 {relay.giftsLeft} 份</small>
        </div>
        <div className="remote-now-title">{relay.title}</div>
        {relay.step === 'finished'
          ? <p className="remote-hint">{relayEndText(relay)}，可以切換到下一個獎項。</p>
          : <RelayButton className="remote-cta remote-cta-start" rollingClass="remote-cta-stop" />}
      </section>
      ) : offDraw ? (
      <section className="remote-card highlight">
        <div className="remote-card-head"><h2>目前環節</h2></div>
        <div className="remote-now-title">{offDraw.title}</div>
        <div className="remote-now-sub">{offDraw.hint}</div>
        <button type="button" className="remote-cta remote-cta-start" disabled={cueBusy || !offDraw.next} onClick={() => offDraw.next?.()}>{offDraw.label}</button>
      </section>
      ) : (
      <section className="remote-card highlight">
        <div className="remote-card-head">
          <h2>目前抽獎</h2>
          <small>剩餘 {remaining} / {prizeLimit(prize)} 名</small>
        </div>
        <div className="remote-now-title">{prize.name}</div>
        <div className="remote-now-sub">{giftLabel(prize)} · 可抽 {poolCount} 人</div>

        <button
          type="button"
          className={`remote-cta ${rolling ? 'remote-cta-stop' : 'remote-cta-start'}`}
          disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
          onClick={() => void onDraw()}
        >
          {rolling ? (stopReady ? '■ 停止 · 揭曉' : '幸運匯聚中…') : `▶ 開始抽獎（抽 ${effective} 人）`}
        </button>

        <div className="remote-stepper">
          <span style={{ fontSize: 14, color: 'var(--muted)' }}>本輪抽取人數</span>
          <div className="remote-stepper-controls">
            <button
              type="button"
              aria-label="減少本輪人數"
              disabled={rolling || batch <= 1}
              onClick={() => onStepBatch(-1)}
            >
              −
            </button>
            <strong>{batch}</strong>
            <button
              type="button"
              aria-label="增加本輪人數"
              disabled={rolling || batch >= draw.batchMax}
              onClick={() => onStepBatch(1)}
            >
              ＋
            </button>
          </div>
        </div>

        {deptStrategy.mode !== 'off' && (
          <p className="remote-hint">
            {deptStrategy.mode === 'coverage'
              ? `部門保底已生效（${effective} 名額 ≥ ${deptStrategy.groupCount} 分組）`
              : deptStrategy.mode === 'top4-boost'
                ? `一至四等獎自適應傾斜：${deptStrategy.boostedGroups.map((g) => `${g.label}(${g.multiplier.toFixed(1)}×)`).join('、')}${deptStrategy.uniqueDept ? ' · 不重複部門' : ''}`
                : `目前名額小於保底分組數（${deptStrategy.groupCount}），將全隨機抽取${deptStrategy.uniqueDept ? ' · 不重複部門' : ''}`}
          </p>
        )}

        <ShowcasePageControl variant="remote" />

        {(phase === 'done' && winners.length > 0) || (phase === 'idle' && prizeWinners.length > 0) ? (
          <>
            <div className="remote-now-label">
              {phase === 'done' && winners.length > 0
                ? `本輪中獎名單（${winners.length} 人）`
                : `本獎項已中獎名單（${prizeWinners.length} 人）`}
            </div>
            <div className="remote-winners">
              {listed.slice(0, REMOTE_WINNER_CHIPS).map((w, i) => (
                <span className="remote-winner-chip" key={`${w.id}-${i}`}>
                  {winnerText(w, showDept)}
                </span>
              ))}
            </div>
            {listed.length > REMOTE_WINNER_CHIPS && (
              <p className="remote-hint">另外還有 {listed.length - REMOTE_WINNER_CHIPS} 人，完整名單請看大螢幕或「中獎記錄」。</p>
            )}
          </>
        ) : null}
      </section>
      )}

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>獎項切換</h2>
          <small>點選同步到大螢幕</small>
        </div>
        <div className="remote-prize-grid">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`remote-prize-btn${item.active ? ' active' : ''}`}
              disabled={rolling}
              onClick={() => void item.select()}
            >
              <strong>{item.title}</strong>
              <span>{drawItemStatus(item)}{item.step?.kind === 'relay' && ' · 接力'}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>大螢幕快捷控制</h2>
          <small>即時傳送到投影電腦</small>
        </div>
        <div className="remote-grid-3">
          <button
            type="button"
            className="remote-big-btn"
            disabled={!stageOnline}
            onClick={() => onSendCmd({ kind: 'bgm', action: 'toggle' })}
          >
            <span>♫ 音樂</span>
            <small>播放/暫停</small>
          </button>
          <button
            type="button"
            className="remote-big-btn"
            disabled={!stageOnline}
            onClick={() => onSendCmd({ kind: 'fullscreen' })}
          >
            <span>⛶ 全螢幕</span>
            <small>切換大螢幕</small>
          </button>
          <button
            type="button"
            className="remote-big-btn"
            disabled={rolling}
            onClick={onAskReset}
          >
            <span>↺ 待機</span>
            <small>清空揭曉</small>
          </button>
        </div>
        {active && (
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            disabled={rolling || cueBusy}
            onClick={() => void onReturnToStage()}
          >
            切回抽獎大螢幕（收起目前 PPT / 過場）
          </button>
        )}
      </section>
    </>
  )
}
