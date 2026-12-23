import { useEffect, useRef, useState } from 'react'
import { prizeLimit, useStore } from '../store/useStore'
import { isOpenRelay, ORDER_LABELS, useRelay, type RelaySession } from '../store/relay'
import { useUsedCounts } from '../hooks/useLottery'
import { effectivePrizeTier } from '../lib/prizeEffect'
import { playSfx } from '../lib/audio'
import { randomInt } from '../lib/random'
import { Confetti, type ConfettiTier } from './Confetti'
import { RelayButton, useRelayButton } from './RelayButton'

const STRIP_LIMIT = 6
const ORDER_LIMIT = 25
const RESULT_LIMIT = 15

/** 長獎品名改用較小的字，完整顯示 */
const longClass = (text: string) => ([...text].length > 10 ? ' is-long' : '')

function RollingCard({ session }: { session: RelaySession }) {
  const interval = useStore((s) => s.draw.rollInterval)
  const [index, setIndex] = useState(0)
  const { roll } = session
  useEffect(() => {
    const id = setInterval(() => {
      // 每次都換成不同的一個，只剩一個時就固定顯示
      setIndex((i) => (roll.length > 1 ? (i + 1 + randomInt(roll.length - 1)) % roll.length : 0))
    }, Math.max(40, interval))
    return () => clearInterval(id)
  }, [roll, interval])
  const item = roll[index % roll.length]
  if (!item) return null
  return 'gift' in item ? (
    <div className={`relay-card is-rolling${longClass(item.gift)}`}>
      <strong>{item.gift}</strong>
      <small>{item.prizeName}</small>
    </div>
  ) : (
    <div className="relay-card is-rolling">
      <strong>{item.name}</strong>
      <small>{item.dept || '—'}</small>
    </div>
  )
}

function PersonLine({ name, dept, id }: { name: string; dept: string; id: string }) {
  return (
    <>
      <strong>{name}</strong>
      <small>{[dept, id].filter(Boolean).join(' · ')}</small>
    </>
  )
}

function Center({ session }: { session: RelaySession }) {
  const last = session.history[session.history.length - 1]
  switch (session.step) {
    case 'person':
      return (
        <>
          <p className="relay-lead">{session.order === 'shuffle' ? '準備抽出全場的出場順序' : session.done ? '準備抽出下一位' : '準備抽出第一位'}</p>
          <div className="relay-card is-empty"><strong>?</strong></div>
        </>
      )
    case 'rolling-person':
      return (
        <>
          <p className="relay-lead">{session.order === 'shuffle' ? '正在隨機排列出場順序' : '下一位幸運兒是…'}</p>
          <RollingCard session={session} />
        </>
      )
    case 'order':
      return (
        <>
          <p className="relay-lead">出場順序 · 共 {session.peopleLeft} 人</p>
          <ol className={`relay-order${session.upcoming.length > 15 ? ' is-dense' : ''}`}>
            {session.upcoming.slice(0, ORDER_LIMIT).map((p, i) => (
              <li key={p.id}><b>{i + 1}</b><span>{p.name}</span></li>
            ))}
          </ol>
          {session.peopleLeft > ORDER_LIMIT && <p className="draw-hint">其餘 {session.peopleLeft - ORDER_LIMIT} 人依序接續</p>}
        </>
      )
    case 'gift':
      return (
        <>
          <p className="relay-lead">請上台抽獎</p>
          <div className="relay-card is-person" key={session.current?.id}>{session.current && <PersonLine {...session.current} />}</div>
        </>
      )
    case 'rolling-gift':
      return (
        <>
          <p className="relay-lead"><b>{session.current?.name}</b> 抽到的是…</p>
          <RollingCard session={session} />
        </>
      )
    case 'result':
      return last ? (
        <>
          <p className="relay-lead">恭喜 <b>{last.person.name}</b>{last.person.dept && ` · ${last.person.dept}`}</p>
          <div className={`relay-card is-gift${longClass(last.gift)}`} key={session.done}>
            <strong>{last.gift}</strong>
            <small>{last.prizeName}</small>
          </div>
        </>
      ) : null
    case 'finished':
      return (
        <>
          <p className="relay-lead">接力抽獎圓滿完成 · 共 {session.done} 位得主</p>
          <ol className={`relay-order is-result${session.history.length > 9 ? ' is-dense' : ''}`}>
            {session.history.slice(-RESULT_LIMIT).map((h) => (
              <li key={h.person.id}><span>{h.person.name}</span><em>{h.gift}</em></li>
            ))}
          </ol>
          {session.done > RESULT_LIMIT && <p className="draw-hint">顯示最後 {RESULT_LIMIT} 位，完整名單請看中獎記錄</p>}
        </>
      )
  }
}

/** 今晚的抽獎流程（不列 PPT 與過場），目前這一場保持在可見範圍 */
function Schedule({ session }: { session: RelaySession }) {
  const steps = useStore((s) => s.flow.steps)
  const prizes = useStore((s) => s.prizes)
  const sessions = useRelay((s) => s.view.sessions)
  const used = useUsedCounts()
  const current = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const item = current.current
    const list = item?.parentElement
    if (item && list) list.scrollTop = item.offsetTop - list.offsetTop - (list.clientHeight - item.clientHeight) / 2
  }, [session.stepId])

  const items = steps.flatMap((step) => {
    if (step.kind === 'relay') {
      const own = sessions.find((s) => s.stepId === step.id)
      const done = !!own && !isOpenRelay(own)
      return [{ id: step.id, title: step.title, done, note: done ? '✓' : own?.done ? `已抽 ${own.done}` : '' }]
    }
    const prize = step.kind === 'lottery' && prizes.find((p) => p.id === step.prizeId)
    if (!prize) return []
    const n = used[prize.id] ?? 0
    const done = n >= prizeLimit(prize)
    return [{ id: step.id, title: step.title, done, note: done ? '✓' : `${n}/${prizeLimit(prize)}` }]
  })
  return (
    <ol className="relay-schedule">
      {items.map((item) => {
        const active = item.id === session.stepId
        return (
          <li key={item.id} ref={active ? current : undefined} aria-current={active ? 'step' : undefined} className={active ? 'active' : item.done ? 'done' : ''}>
            <span>{item.title}</span><em>{item.note}</em>
          </li>
        )
      })}
    </ol>
  )
}

/** 大螢幕的接力抽獎畫面，取代一般抽獎的獎項列與名字牆 */
export function RelayArena({ session }: { session: RelaySession }) {
  const prizes = useStore((s) => s.prizes)
  const audio = useStore((s) => s.audio)
  const draw = useStore((s) => s.draw)
  const send = useRelay((s) => s.send)
  const { rolling, press } = useRelayButton()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.matches('input,textarea,select,button')) return
      if (e.code !== 'Space') return
      e.preventDefault()
      if (!e.repeat) press()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [press])

  const sound = audio.sfxEnabled && draw.soundOnDraw
  useEffect(() => {
    if (!rolling || !sound || audio.rollSfx === 'none') return
    const id = setInterval(() => playSfx(audio.rollSfx, audio.sfxVolume * 0.55), 150)
    return () => clearInterval(id)
  }, [rolling, sound, audio.rollSfx, audio.sfxVolume])

  // 只在這個畫面親眼看到抽出獎品時慶祝；重新整理後停在揭曉畫面時不重播
  const [confetti, setConfetti] = useState<{ key: number; tier: ConfettiTier }>({ key: 0, tier: 'normal' })
  const seen = useRef({ id: session.id, done: session.done })
  useEffect(() => {
    const before = seen.current
    seen.current = { id: session.id, done: session.done }
    if (before.id !== session.id || session.done <= before.done) return
    const last = session.history[session.history.length - 1]
    const prize = prizes.find((p) => p.id === last?.prizeId)
    setConfetti((c) => ({ key: c.key + 1, tier: prize ? effectivePrizeTier(prize) : 'normal' }))
    if (sound) playSfx(audio.winSfx, audio.sfxVolume)
  }, [session, prizes, sound, audio.winSfx, audio.sfxVolume])

  const recent = session.history.slice(-STRIP_LIMIT).reverse()
  return (
    <>
      <section className="draw-layout relay-layout">
        <aside className="prize-panel">
          {session.stepId ? (
            <>
              <div className="panel-label">今晚流程 <span>SCHEDULE</span></div>
              <Schedule session={session} />
            </>
          ) : (
            <>
              <div className="panel-label">{session.upcoming.length ? <>接下來 <span>NEXT</span></> : session.title}</div>
              <ul className="relay-side">
                {session.upcoming.slice(0, 8).map((p) => <li key={p.id}>{p.name}</li>)}
              </ul>
            </>
          )}
          <div className="pool-summary">
            <span>{session.step === 'order' || session.order !== 'relay' ? '等待上台' : '可能被抽到'}</span>
            <strong>{session.peopleLeft} 人</strong>
          </div>
          <div className="pool-summary">
            <span>剩餘獎品</span>
            <strong>{session.giftsLeft} 份</strong>
          </div>
        </aside>

        <div className="arena" aria-live="polite">
          <div className="arena-top">
            <span>{session.title}</span>
            <span className="arena-round-pill">{ORDER_LABELS[session.order]}</span>
          </div>
          <div className="orbital ring-one" />
          <div className="orbital ring-two" />
          <div className="orbital ring-three" />
          <div className="center-stage relay-center"><Center session={session} /></div>
          {session.step !== 'finished' && (recent.length > 0 || session.upcoming.length > 0) && (
            <div className="relay-strip">
              {session.stepId && session.step !== 'order' && session.upcoming.length > 0 && (
                <p><b>接下來</b>{session.upcoming.slice(0, 3).map((p) => p.name).join('、')}</p>
              )}
              {recent.length > 0 && (
                <p><b>已抽出 {session.done} 人</b>{recent.map((h) => <span key={h.person.id}>{h.person.name}<em>{h.gift}</em></span>)}</p>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="draw-controls">
        <RelayButton className="draw-button" rollingClass="is-rolling" />
        {session.step === 'gift' && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void send('skip')}>不在場，跳過</button>
        )}
        {session.step === 'finished' && (
          <button type="button" className="btn btn-outline" onClick={() => void send('end')}>回到一般抽獎</button>
        )}
        <div className="shortcut">
          <kbd>Space</kbd> 開始 / 停止 / 下一位 <span>·</span> <kbd>F</kbd> 全螢幕
        </div>
      </div>
      <Confetti fireKey={confetti.key} enabled={draw.confetti} tier={confetti.tier} />
    </>
  )
}
