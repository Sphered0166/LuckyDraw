import { prizeLimit } from '../store/useStore'
import type { DeptDrawStrategyInfo } from '../lib/draw'
import { giftLabel, winnerText } from '../lib/gifts'
import type { CmdKind } from '../store/live'
import type { DrawSettings, FlowStep, Phase, Prize, Winner } from '../store/types'

export function RemoteLotteryTab({
  prizes,
  prize,
  selectedPrizeId,
  usedCounts,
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
  onSelectPrize,
  onSendCmd,
  onAskReset,
  onReturnToStage,
}: {
  prizes: Prize[]
  prize: Prize
  selectedPrizeId: string
  usedCounts: Record<string, number>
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
  onSelectPrize: (id: string) => void
  onSendCmd: (cmd: CmdKind) => void
  onAskReset: () => void
  onReturnToStage: () => Promise<void>
}) {
  return (
    <>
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

        {(phase === 'done' && winners.length > 0) || (phase === 'idle' && prizeWinners.length > 0) ? (
          <>
            <div className="remote-now-label">
              {phase === 'done' && winners.length > 0
                ? `本輪中獎名單（${winners.length} 人）`
                : `本獎項已中獎名單（${prizeWinners.length} 人）`}
            </div>
            <div className="remote-winners">
              {(phase === 'done' && winners.length > 0 ? winners : prizeWinners).map((w, i) => (
                <span className="remote-winner-chip" key={`${w.id}-${i}`}>
                  {winnerText(w)}
                </span>
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>獎項切換</h2>
          <small>點選同步到大螢幕</small>
        </div>
        <div className="remote-prize-grid">
          {prizes.map((p) => {
            const used = usedCounts[p.id] ?? 0
            const limit = prizeLimit(p)
            const activePrize = p.id === selectedPrizeId
            return (
              <button
                key={p.id}
                type="button"
                className={`remote-prize-btn${activePrize ? ' active' : ''}`}
                disabled={rolling}
                onClick={() => onSelectPrize(p.id)}
              >
                <strong>{p.name}</strong>
                <span>{used >= limit ? '已抽滿' : `已抽 ${used}/${limit}`}</span>
              </button>
            )
          })}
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
