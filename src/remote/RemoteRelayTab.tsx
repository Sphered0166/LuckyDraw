import { useEffect, useRef, useState } from 'react'
import { relayEndText, useRelay, type RelaySession } from '../store/relay'
import { RelayButton } from '../components/RelayButton'

const HANDOVER_KEY = 'lucky-night:relay-handover'
const HOLD_MS = 3000
/** 這支手機目前交給上台的人使用：不能自動切到有其他操作的分頁 */
export const isHandover = () => sessionStorage.getItem(HANDOVER_KEY) === '1'

function statusOf(s: RelaySession): { title: string; sub: string } {
  const last = s.history[s.history.length - 1]
  switch (s.step) {
    case 'gift':
      return { title: s.current?.name ?? '', sub: '請按下按鈕，抽出你的獎品' }
    case 'rolling-gift':
      return { title: s.current?.name ?? '', sub: '看好時機，按下停止' }
    case 'result':
      return { title: last?.gift ?? '', sub: `恭喜 ${last?.person.name ?? ''}` }
    case 'finished':
      return { title: relayEndText(s), sub: `共 ${s.done} 位得主` }
    case 'order':
      return { title: '出場順序已排好', sub: `共 ${s.peopleLeft} 人` }
    default:
      return { title: s.order === 'shuffle' ? '抽出場順序' : s.done ? '抽出下一位' : '抽出第一位', sub: `還有 ${s.peopleLeft} 人` }
  }
}

/** 按住才會離開，避免上台的人誤觸而看到其他操作 */
function HoldToExit({ onExit }: { onExit: () => void }) {
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stop = () => {
    clearTimeout(timer.current)
    setHolding(false)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      className={`relay-exit${holding ? ' holding' : ''}`}
      onPointerDown={() => {
        setHolding(true)
        timer.current = setTimeout(onExit, HOLD_MS)
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {holding ? '繼續按住…' : '主持人：按住 3 秒離開'}
    </button>
  )
}

export function RemoteRelayTab({ onChangeStep, hasPrev, hasNext, busy }: {
  onChangeStep: (delta: -1 | 1) => void
  hasPrev: boolean
  hasNext: boolean
  busy: boolean
}) {
  const session = useRelay((s) => s.view.session)
  const send = useRelay((s) => s.send)
  // 手機休眠後瀏覽器可能重新載入頁面，記住目前是交給上台的人使用
  const [handover, setHandover] = useState(isHandover)
  const change = (on: boolean) => {
    if (on) sessionStorage.setItem(HANDOVER_KEY, '1')
    else sessionStorage.removeItem(HANDOVER_KEY)
    setHandover(on)
  }

  if (!session && !handover) {
    return (
      <section className="remote-card">
        <div className="remote-card-head"><h2>接力抽獎</h2></div>
        <p className="remote-hint">目前沒有進行中的場次。請從「流程 / PPT」投放排好的接力抽獎環節，或在電腦管理後台的「接力抽獎」臨時加一場。</p>
      </section>
    )
  }

  const status = session ? statusOf(session) : { title: '請稍候', sub: '等待主持人開始' }
  if (handover) {
    return (
      <div className="relay-handover">
        <div className="relay-handover-text">
          <strong>{status.title}</strong>
          <span>{status.sub}</span>
        </div>
        {session && session.step !== 'finished' && <RelayButton className="relay-handover-btn" rollingClass="is-rolling" />}
        <HoldToExit onExit={() => change(false)} />
      </div>
    )
  }

  return (
    <section className="remote-card highlight">
      <div className="remote-card-head">
        <h2>{session!.title}</h2>
        <small>已抽 {session!.done} 人 · 剩 {session!.giftsLeft} 份</small>
      </div>
      <div className="remote-now-title">{status.title}</div>
      <div className="remote-now-sub">{status.sub}</div>
      {session!.step === 'finished' ? (
        <button type="button" className="remote-cta remote-cta-start" onClick={() => void send('end')}>回到一般抽獎</button>
      ) : (
        <RelayButton className="remote-cta remote-cta-start" rollingClass="remote-cta-stop" />
      )}
      <div className="remote-grid-2">
        <button type="button" className="remote-big-btn" disabled={session!.step !== 'gift'} onClick={() => void send('skip')}>
          <span>跳過</span>
          <small>不在場，換下一位</small>
        </button>
        <button type="button" className="remote-big-btn primary" onClick={() => change(true)}>
          <span>交給上台的人</span>
          <small>只顯示一顆按鈕</small>
        </button>
      </div>
      {(hasPrev || hasNext) && (
        <div className="remote-grid-2">
          <button type="button" className="remote-big-btn" disabled={!hasPrev || busy || session!.step.startsWith('rolling')} onClick={() => onChangeStep(-1)}>
            <span>← 上一環節</span>
          </button>
          <button type="button" className={`remote-big-btn${session!.step === 'finished' ? ' primary' : ''}`} disabled={!hasNext || busy || session!.step.startsWith('rolling')} onClick={() => onChangeStep(1)}>
            <span>下一環節 →</span>
          </button>
        </div>
      )}
    </section>
  )
}
