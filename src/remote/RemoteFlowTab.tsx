import { useState } from 'react'
import { advanceLabel, nativePageOf, startIndexOf, stepTitle } from '../lib/flow'
import { isUnassignedDraw, nothingToDraw } from '../lib/flowAdvance'
import { giftLabel, winnerText } from '../lib/gifts'
import { useStore } from '../store/useStore'
import { relayStatus, relaySummary, useRelay } from '../store/relay'
import { RelayButton } from '../components/RelayButton'
import type { EventFlow, FlowDeck, FlowStep, Phase, Prize, Winner } from '../store/types'

export function RemoteFlowTab({
  flow,
  active,
  activeIndex,
  reusableDecks,
  startLabel,
  prizes,
  prize,
  remaining,
  effective,
  phase,
  rolling,
  stopReady,
  winners,
  cueBusy,
  nativeRunning,
  nativeClick,
  onActivate,
  onChangeStep,
  onTurnSlide,
  onPlayDeckPage,
  onDraw,
  onOpenLotteryTab,
}: {
  flow: EventFlow
  active: FlowStep | null
  activeIndex: number
  reusableDecks: FlowDeck[]
  /** 還沒進流程時開始按鈕上的字：有抽獎進度時是「接續流程」 */
  startLabel: string
  prizes: Prize[]
  prize: Prize
  remaining: number
  effective: number
  phase: Phase
  rolling: boolean
  stopReady: boolean
  winners: Winner[]
  cueBusy: boolean
  nativeRunning: boolean
  nativeClick: { index: number; count: number } | null
  onActivate: (id: string | null, slideIndex?: number) => Promise<void>
  onChangeStep: (delta: -1 | 1) => void
  onTurnSlide: (delta: -1 | 1) => Promise<void>
  onPlayDeckPage: (deck: FlowDeck, originalPage: number) => void
  onDraw: () => Promise<void>
  onOpenLotteryTab: () => void
}) {
  const showDept = useStore((s) => s.roster.hasDept)
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)
  const { session: relay, sessions } = useRelay((s) => s.view)

  const playerDeck = reusableDecks.find((deck) => deck.id === playerDeckId) ?? reusableDecks[0] ?? null
  const playerPageValue = playerDeck?.pages.some((page, index) => (page.pptxPage ?? index + 1) === playerPage)
    ? playerPage
    : playerDeck?.pages[0]?.pptxPage ?? 1

  return (
    <>
      <section className="remote-card highlight">
        <div className="remote-card-head">
          <h2>目前大螢幕畫面</h2>
          <small>
            {activeIndex >= 0
              ? `第 ${activeIndex + 1} / ${flow.steps.length} 環節`
              : active
                ? '直接播放 PPT'
                : '自由抽獎'}
          </small>
        </div>
        <div className="remote-now-title">{active ? stepTitle(active, prizes) : '抽獎大螢幕'}</div>
        <div className="remote-now-sub">
          {active?.kind === 'slides'
            ? `${active.nativePlayback ? `原 PPT 第 ${nativePageOf(active, flow.slideIndex)} 頁` : ''}${active.slideAssetIds.length > 1 ? `${active.nativePlayback ? ' · ' : ''}${activeIndex < 0 ? '整份 PPT' : '本環節'} ${flow.slideIndex + 1} / ${active.slideAssetIds.length} 頁` : (active.nativePlayback ? '' : '單頁圖片')}${nativeRunning && nativeClick?.count ? ` · 動畫 ${nativeClick.index}/${nativeClick.count}` : ''}`
            : isUnassignedDraw(active)
              ? '抽獎環節 · 還沒選擇獎項，請到電腦的「流程編排」設定'
            : active?.kind === 'lottery'
              ? `抽獎環節 · ${prizes.find((p) => p.id === active.prizeId)?.name ?? prize.name}（剩餘 ${remaining} 名）`
              : active?.kind === 'relay' || relay
                ? `接力抽獎 · ${relay?.title ?? '已收起'}${relay ? ` · 已抽 ${relay.done} 人` : ''}`
              : active?.kind === 'interlude'
                ? '過場畫面'
              : active?.kind === 'ending'
                ? '抽獎結束頁'
                : `${prize.name} · ${giftLabel(prize)} · 剩餘 ${remaining} 名`}
        </div>

        {active?.kind === 'slides' && (
          <>
            <div className="remote-grid-2">
              <button
                type="button"
                className="remote-big-btn"
                disabled={cueBusy || (!active.nativePlayback && flow.slideIndex <= 0 && activeIndex <= 0)}
                onClick={() => void onTurnSlide(-1)}
              >
                <span>← 上一動畫 / 頁</span>
                <small>回退一步</small>
              </button>
              <button
                type="button"
                className="remote-big-btn primary"
                disabled={cueBusy}
                onClick={() => void onTurnSlide(1)}
              >
                <span>下一動畫 / 頁 →</span>
                <small>末頁自動進下一環節</small>
              </button>
            </div>

            {active.slideAssetIds.length > 1 && (
              <div className="remote-select-row">
                <span className="remote-now-label">{active.nativePlayback ? '跳到原 PPT' : '跳到頁碼'}</span>
                <select
                  aria-label="跳到指定投影片頁碼"
                  value={flow.slideIndex + 1}
                  disabled={cueBusy}
                  onChange={(e) => {
                    const page = Number(e.target.value)
                    void onActivate(active.id, page - 1)
                  }}
                >
                  {active.slideAssetIds.map((_, index) => (
                    <option key={index} value={index + 1}>
                      第 {active.nativePlayback ? nativePageOf(active, index) : index + 1} 頁
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        {relay ? (
          relay.step !== 'finished' && <RelayButton className="remote-cta remote-cta-start" rollingClass="remote-cta-stop" />
        ) : (!active || !nothingToDraw(active)) && (
          <button
            type="button"
            className={`remote-cta ${rolling ? 'remote-cta-stop' : 'remote-cta-start'}`}
            disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
            onClick={() => void onDraw()}
          >
            {rolling
              ? stopReady
                ? '■ 停止 · 揭曉中獎'
                : '幸運匯聚中…'
              : `▶ 開始抽「${prize.name}」(${effective}人)`}
          </button>
        )}

        {phase === 'done' && winners.length > 0 && !relay && (!active || active.kind === 'lottery') && (
          <div className="remote-winners">
            {winners.map((w) => (
              <span className="remote-winner-chip" key={w.id}>
                {winnerText(w, showDept)}
              </span>
            ))}
          </div>
        )}

        <div className="remote-grid-2">
          <button
            type="button"
            className="remote-big-btn"
            disabled={rolling || cueBusy || activeIndex <= 0}
            onClick={() => onChangeStep(-1)}
          >
            <span>← 上一環節</span>
          </button>
          <button
            type="button"
            className="remote-big-btn primary"
            disabled={
              rolling ||
              cueBusy ||
              (active ? activeIndex < 0 || !flow.steps[activeIndex + 1] : !flow.steps.length)
            }
            onClick={() => onChangeStep(1)}
          >
            <span>{active ? advanceLabel(flow.steps[activeIndex + 1]) : startLabel}</span>
          </button>
        </div>

        <div className="remote-grid-2">
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            disabled={rolling || cueBusy || !active}
            onClick={() => void onActivate(null)}
          >
            返回抽獎大螢幕
          </button>
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            onClick={onOpenLotteryTab}
          >
            切獎 / 調人數 →
          </button>
        </div>
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>演出流程清單</h2>
          <small>{flow.steps.length} 個環節 · 點「投放」直達</small>
        </div>

        {flow.steps.length === 0 ? (
          <p className="remote-hint">
            尚未編排流程。可先在電腦端「流程編排」匯入 PPT 與新增環節，或直接切到上方「抽獎 / 切獎」頁控制抽獎。
          </p>
        ) : (
          <ol className="remote-step-list">
            {flow.steps.map((step, index) => {
              const isCurrent = step.id === flow.activeStepId
              const prizeName = step.kind === 'lottery'
                ? prizes.find((p) => p.id === step.prizeId)?.name ?? '未指定獎項'
                : ''
              return (
                <li key={step.id} className={`remote-step-item${isCurrent ? ' active' : ''}`}>
                  <span className="remote-step-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="remote-step-kind">
                    {step.kind === 'slides' ? 'PPT' : step.kind === 'lottery' ? '抽獎' : step.kind === 'relay' ? '接力' : step.kind === 'ending' ? '結束' : '過場'}
                  </span>
                  <div className="remote-step-main">
                    <strong>{stepTitle(step, prizes)}</strong>
                    <small>
                      {step.kind === 'slides'
                        ? (step.slideAssetIds.length === 1 && step.pptxAssetId
                          ? `原 PPT 第 ${nativePageOf(step, 0)} 頁`
                          : `共 ${step.slideAssetIds.length} 頁`)
                        : step.kind === 'lottery'
                          ? prizeName
                          : step.kind === 'relay'
                            ? `${relayStatus(sessions.find((s) => s.stepId === step.id), relay?.stepId === step.id)} · ${relaySummary(step.relay, prizes)}`
                            : step.kind === 'ending' ? '抽獎結束頁' : '過場頁'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${isCurrent ? 'btn-primary' : 'btn-outline'}`}
                    style={{ minHeight: 36 }}
                    disabled={rolling || cueBusy || (step.kind === 'slides' && !step.slideAssetIds.length)}
                    onClick={() => void onActivate(step.id, startIndexOf(step))}
                  >
                    {isCurrent ? '重播' : '投放'}
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {playerDeck && (
        <section className="remote-card">
          <div className="remote-card-head">
            <h2>直接播放已匯入 PPT</h2>
            <small>任意頁直跳</small>
          </div>
          <div className="remote-select-row">
            <select
              aria-label="選擇直接播放的 PPT"
              value={playerDeck.id}
              disabled={cueBusy}
              onChange={(e) => {
                setPlayerDeckId(e.target.value)
                setPlayerPage(1)
              }}
            >
              {reusableDecks.map((deck) => (
                <option key={deck.id} value={deck.id}>
                  {deck.name}（{deck.pages.length} 頁）
                </option>
              ))}
            </select>
            <select
              aria-label="選擇原始頁碼"
              style={{ maxWidth: 112 }}
              value={playerPageValue}
              disabled={cueBusy}
              onChange={(e) => setPlayerPage(Number(e.target.value))}
            >
              {playerDeck.pages.map((page, index) => (
                <option key={page.assetId} value={page.pptxPage ?? index + 1}>
                  第 {page.pptxPage ?? index + 1} 頁
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: 44 }}
            disabled={rolling || cueBusy}
            onClick={() => onPlayDeckPage(playerDeck, playerPageValue)}
          >
            播放 / 跳到此頁
          </button>
        </section>
      )}
    </>
  )
}
