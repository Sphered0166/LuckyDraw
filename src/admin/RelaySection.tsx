import { useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { relayEndText,
  canContinueRelay,
  defaultRelayConfig,
  isOpenRelay,
  ORDER_LABELS,
  relayStatus,
  useRelay,
  type RelayOutline,
  type RelayPlan,
  type RelaySession,
} from '../store/relay'
import { useStorage } from '../lib/persist'
import { zoneLabel } from '../lib/zones'
import { useFlowController } from '../hooks/useFlowController'
import { askConfirm } from '../components/ConfirmDialog'
import { RelayButton } from '../components/RelayButton'
import { toastError } from '../components/Toast'
import { RelayConfigFields } from './RelayConfigFields'
import { Section } from './ui'

function Setup() {
  const prizes = useStore((s) => s.prizes)
  const send = useRelay((s) => s.send)
  const busy = useRelay((s) => s.busy)
  const [config, setConfig] = useState(() => defaultRelayConfig(prizes))
  const [plan, setPlan] = useState<RelayPlan | null>(null)

  const start = async () => {
    const live = useLive.getState()
    if (live.snapshot.phase === 'rolling') {
      toastError('一般抽獎正在進行，請先停止')
      return
    }
    if (live.snapshot.phase === 'done') live.resetLive()
    // 獎項可能在別處被刪除，只送還存在的
    await send('start', { ...config, prizeIds: config.prizeIds.filter((id) => prizes.some((p) => p.id === id)) })
  }

  return (
    <Section title="臨時加一場" sub="設定後馬上開始">
      <p className="gift-note" style={{ marginBottom: 14 }}>
        要事先排好，請到「流程編排」新增「接力抽獎」環節，現場按「下一環節」就會直接進入。
      </p>
      <RelayConfigFields value={config} onChange={setConfig} onPlan={setPlan} />
      <button type="button" className="btn btn-primary" disabled={busy || !plan?.people || !plan.gifts} onClick={() => void start()}>
        開始接力抽獎
      </button>
    </Section>
  )
}

export async function discardRelay(s: RelayOutline) {
  const ok = await askConfirm({
    title: `清除「${s.title}」的進度？`,
    message: `已抽出的 ${s.done} 筆中獎記錄會保留，但輪到誰、跳過誰等進度會清掉，之後要重新開始。`,
    confirmText: '清除進度',
    danger: true,
  })
  if (ok) await useRelay.getState().send('discard', { id: s.id })
}

/** 暫停中與已完成的場次 */
function OtherSessions({ activate }: { activate: (id: string) => Promise<void> }) {
  const steps = useStore((s) => s.flow.steps)
  const { session, sessions } = useRelay((s) => s.view)
  const send = useRelay((s) => s.send)
  const others = sessions.filter((s) => s.id !== session?.id)
  if (!others.length) return null
  /** 回到那一場；抽完的場次回去之後重新開啟 */
  const goOn = async (s: RelayOutline, inFlow: boolean) => {
    if (inFlow) await activate(s.stepId!)
    else await send('resume', { id: s.id })
    const now = useRelay.getState().view.session
    if (now?.id === s.id && !isOpenRelay(now)) await send('continue')
  }
  return (
    <Section title="其他場次" sub="離開後會保留進度">
      <ul className="relay-sessions">
        {others.map((s) => {
          const inFlow = steps.some((step) => step.id === s.stepId)
          return (
            <li key={s.id}>
              <span><strong>{s.title}</strong> <small>{relayStatus(s, false)}{s.current && isOpenRelay(s) && ` · 輪到 ${s.current.name}`}</small></span>
              {(isOpenRelay(s) || canContinueRelay(s)) && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={!inFlow && !!session}
                  title={!inFlow && session ? '請先暫停或結束目前這場' : !isOpenRelay(s) ? `還可上台 ${s.peopleLeft} 人、剩 ${s.giftsLeft} 份獎品` : undefined}
                  onClick={() => void goOn(s, inFlow)}
                >
                  接著抽
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void discardRelay(s)}>清除進度</button>
            </li>
          )
        })}
      </ul>
      <p className="gift-note" style={{ marginTop: 10 }}>各場得主都在「中獎記錄」，可以依場次篩選。</p>
    </Section>
  )
}

const STEP_TEXT: Record<RelaySession['step'], string> = {
  person: '等待抽人',
  'rolling-person': '正在抽人',
  order: '順序已排好，等待第一位上台',
  gift: '等待上台抽獎',
  'rolling-gift': '正在抽獎品',
  result: '已抽出',
  finished: '本場已抽完',
}

function Running({ session, next }: { session: RelaySession; next: (() => void) | null }) {
  const send = useRelay((s) => s.send)
  const showDept = useStore((s) => s.roster.hasDept)
  const rolling = session.step.startsWith('rolling')
  const end = async () => {
    const ok = await askConfirm({
      title: `提早結束「${session.title}」？`,
      message: `已抽出的 ${session.done} 筆中獎記錄會保留；還沒抽獎的人與剩下的獎品可以留給其他抽獎。\n只是先離開、等一下要回來，請改按「暫停」。`,
      confirmText: '結束本場',
    })
    if (ok) await send('end')
  }
  const last = session.history[session.history.length - 1]
  const finished = session.step === 'finished'
  const headline =
    session.step === 'result' && last
      ? `${last.person.name} 抽到 ${last.gift}`
      : session.current
        ? `${session.current.name}${showDept && session.current.dept ? ` · ${session.current.dept}` : ''}`
        : ''

  return (
    <>
      <Section
        title={`${session.title} · ${finished ? relayEndText(session) : STEP_TEXT[session.step]}`}
        sub={`${ORDER_LABELS[session.order]} · ${session.zone === null ? '不分區' : zoneLabel(session.zone)}`}
        actions={
          finished ? (
            <>
              {canContinueRelay(session) && (
                <button type="button" className="btn btn-primary btn-sm" title="補了獎品、加了人或作廢了記錄之後，讓這一場接著抽" onClick={() => void send('continue')}>
                  接著抽
                </button>
              )}
              <button type="button" className="btn btn-outline btn-sm" onClick={() => void send('end')}>回到一般抽獎</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-outline btn-sm" disabled={rolling} title="保留進度，先做別的" onClick={() => void send('pause')}>暫停</button>
              <button type="button" className="btn btn-danger btn-sm" disabled={rolling} onClick={() => void end()}>結束本場</button>
            </>
          )
        }
      >
        {headline && <h2 className="relay-headline">{headline}</h2>}
        <div className="row" style={{ gap: 12, margin: '12px 0' }}>
          {!finished && <RelayButton className="btn btn-primary" rollingClass="is-rolling" />}
          {session.step === 'gift' && (
            <button type="button" className="btn btn-outline" onClick={() => void send('skip')}>不在場，跳過</button>
          )}
          {next && <button type="button" className={`btn ${finished ? 'btn-primary' : 'btn-outline'}`} disabled={rolling} onClick={next}>下一環節 →</button>}
        </div>
        <p className="gift-note">
          已抽出 <b>{session.done}</b> 人 · 還可上台 <b>{session.peopleLeft}</b> 人 · 剩餘獎品 <b>{session.giftsLeft}</b> 份
        </p>
        {canContinueRelay(session) && (
          <p className="gift-note">這一場已經結束，但還有人可以上台、也還有獎品，按「接著抽」會從下一位開始。</p>
        )}
        {!finished && (
          <p className="gift-note">
            也可以在大螢幕按空白鍵，或用手機遙控的「接力」分頁操作；手機可切換成只有一顆按鈕的畫面，交給上台的人自己按。
          </p>
        )}
      </Section>

      {session.skipped.length > 0 && (
        <Section title="跳過的人" sub="不影響其他抽獎">
          <div className="zone-chips">
            {session.skipped.map((p) =>
              p.reason === 'absent' ? (
                <button key={p.id} type="button" className="btn btn-outline btn-sm" onClick={() => void send('recall', { personId: p.id })}>
                  {p.name} · 放回
                </button>
              ) : (
                <button
                  key={p.id}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  title="輪到時已中獎，或沒有可抽的獎品。資格恢復後（例如作廢了他的中獎記錄、補了獎品）點一下放回"
                  onClick={() => void send('recall', { personId: p.id })}
                >
                  {p.name} · 已無資格
                </button>
              ),
            )}
          </div>
          <p className="gift-note" style={{ marginTop: 10 }}>
            放回後，{session.order === 'relay' ? '會重新有機會被抽到' : '會排到最後一位'}。「已無資格」的人要等資格恢復才放得回來。
          </p>
        </Section>
      )}

      {session.upcoming.length > 0 && (
        <Section title="接下來" sub={`${session.peopleLeft} 人${session.peopleLeft > session.upcoming.length ? `，顯示前 ${session.upcoming.length} 位` : ''}`}>
          <ol className="relay-list">{session.upcoming.map((p) => <li key={p.id}>{p.name}{showDept && p.dept && <small> {p.dept}</small>}</li>)}</ol>
        </Section>
      )}
      {session.history.length > 0 && (
        <Section title="本場得主" sub="完整名單請看中獎記錄">
          <ul className="relay-list">
            {[...session.history].reverse().map((h) => <li key={h.person.id}>{h.person.name} → {h.gift}</li>)}
          </ul>
        </Section>
      )}
    </>
  )
}

export function RelaySection() {
  const session = useRelay((s) => s.view.session)
  const mode = useStorage((s) => s.mode)
  const { flow, active, activeIndex, activate, changeStep } = useFlowController()
  if (mode !== 'json') {
    return <Section title="接力抽獎"><p className="empty">需要連線到本機服務才能使用，請用桌面版開啟。</p></Section>
  }
  const hasNext = active?.kind === 'relay' && !!flow.steps[activeIndex + 1]
  return (
    <>
      {session ? <Running session={session} next={hasNext ? () => changeStep(1) : null} /> : <Setup />}
      <OtherSessions activate={(id) => activate(id)} />
    </>
  )
}
